# Operations

Runtime guide for the Phase 3 operational layer: Redis caching, BullMQ
queues, the worker process, webhooks, and project metrics. For local setup and
the full env-var reference, start with
[local-development.md](local-development.md).

## Processes and services

| Component | How it runs | Responsibility |
| --- | --- | --- |
| API | `npm run dev` (or `node dist/server.js`) | HTTP, auth, cache reads, job producers |
| Worker | `npm run worker` (or `node dist/worker.js`) | Consumes `emails`, `webhooks`, `project-metrics` |
| PostgreSQL 17 | `docker compose up -d postgres` | Source of truth (`DATABASE_URL`) |
| Redis 7 | `docker compose up -d redis` | Membership/metrics cache, rate-limit counters, and BullMQ backend |

The API process **never** starts BullMQ workers; run one worker process per
queue (or one process for all queues, which is the current default). In Compose
the `worker` service runs `node dist/worker.js` from the built image and reaches
the services as `postgres:5432` / `redis:6379` (the host ports are for host-run
processes).

```bash
docker compose up -d postgres redis   # infrastructure only
npm run dev                           # API on the host
npm run worker                        # worker on the host, second terminal
```

Redis and the queues are enabled by default (`REDIS_ENABLED=true`,
`QUEUE_ENABLED=true`). `REDIS_ENABLED=false` and `QUEUE_ENABLED=false` let the
API run with no Redis at all: cache reads fall back to Postgres and producers
skip enqueueing. Tests keep Redis on only when `REDIS_URL` is set, so a laptop
without Redis still runs the rest of the suite.

## Environment variables

| Variable | Default | Effect |
| --- | --- | --- |
| `REDIS_URL` | `redis://localhost:6379` | Cache + queue connection. |
| `REDIS_ENABLED` | `true` | `false` disables all cache reads/writes. |
| `REDIS_MEMBERSHIP_TTL_SECONDS` | `60` | Membership cache TTL. |
| `REDIS_PROJECT_METRICS_TTL_SECONDS` | `300` | Project metrics cache TTL. |
| `QUEUE_ENABLED` | `true` | `false` makes producers no-op and the worker exit. |
| `WORKER_CONCURRENCY` | `5` | Jobs processed in parallel per worker. |
| `WEBHOOK_TIMEOUT_MS` | `5000` | Per-delivery HTTP timeout. |
| `WEBHOOK_MAX_ATTEMPTS` | `5` | BullMQ attempts for `task.done` deliveries. |
| `DATABASE_POOL_MAX` | `10` | pg pool size per API/worker process. |
| `PG_STATEMENT_TIMEOUT_MS` | `15000` | Postgres statement timeout. |
| `DATABASE_SSL_MODE` | — | Optional `disable` / `require` / `verify-full`; otherwise `DATABASE_URL` `sslmode`. |
| `SHUTDOWN_TIMEOUT_MS` | `15000` | Graceful drain budget for SIGTERM/SIGINT on API and worker. |
| `RATE_LIMIT_STORE` | `memory` | Production requires `redis`; memory is dev/test only. Redis errors reject rate-limited requests with `503 SERVICE_UNAVAILABLE` (fail-closed). |
| `WEBHOOK_ENCRYPTION_KEY` | — | Required in production: base64-encoded 32-byte key. Used for AES-256-GCM webhook secret envelopes (`v1:<keyId>:...`). Rotate by running `npm run webhooks:backfill-secrets` after updating legacy/old-key rows. |
| `OTEL_ENABLED` | `false` | Enables the OpenTelemetry NodeSDK in the API/worker; requires `OTEL_EXPORTER_OTLP_ENDPOINT`. |
| `OTEL_SERVICE_NAME` | — | Optional `service.name` override; defaults to `taskflow-api` or `taskflow-worker`. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | — | Base OTLP/HTTP URL (for example `http://otel-collector:4318`); `/v1/traces` is appended if absent. Required when `OTEL_ENABLED=true`. |
| `METRICS_ENABLED` | `true` | Serves `GET /metrics` when a token is configured. |
| `METRICS_TOKEN` | — | Bearer token protecting `/metrics` (at least 16 chars; production requires it when metrics are enabled and rejects placeholders). Without a token or with metrics disabled the API route returns 404 and the worker listener is not started. |
| `WORKER_METRICS_PORT` | `9464` | Port for the worker's `GET /metrics` listener; bound only when metrics are enabled and `METRICS_TOKEN` is set. |
| `SENTRY_DSN` | — | Enables Sentry error reporting for the API and worker when set. |

Every value is read through `src/config/env.ts`; never add `process.env`
reads in feature code. Tests force `REDIS_ENABLED`/`QUEUE_ENABLED` on only when
`REDIS_URL` is set. Boot fails fast on malformed env values or invalid
production secrets/config (field names only in the error).

## Health checks

- `GET /health`, `GET /health/live`, `GET /api/v1/health/live` — liveness. Always
  `200 { "status": "ok" }`; use for container restart decisions.
- `GET /health/ready`, `GET /api/v1/health/ready` — readiness. Runs
  `SELECT 1` against Postgres and `PING` against Redis (when enabled) and returns
  `200 { "status": "ok", "checks": { "database": "up", "redis": "up", "draining": false } }`.
  Any down dependency returns `503` with `"status": "error"`. With
  `REDIS_ENABLED=false`, Redis reports `"disabled"` and is not a failure.
  During graceful shutdown `checks.draining` flips to `true` and readiness
  returns `503` so load balancers stop routing new requests; liveness stays `200`.

Readiness is the only endpoint that checks Redis; liveness never touches the
database.

## Graceful shutdown and containers

- On `SIGTERM`/`SIGINT`, the API marks itself draining, stops accepting new
  connections, closes idle keep-alive sockets, and waits up to
  `SHUTDOWN_TIMEOUT_MS` for in-flight requests before closing BullMQ queues,
  Redis and Prisma. Duplicate signals are ignored; a drain timeout force-exits
  non-zero.
- The worker stops accepting new jobs (`worker.close()`), then closes queues,
  Redis and Prisma with the same `SHUTDOWN_TIMEOUT_MS` hard deadline.
- The multi-stage `Dockerfile` builds with dev dependencies, then ships a
  production-only runtime as the non-root `node` user. The image healthcheck
  probes `/health/live`; run `npx prisma migrate deploy` from a release job, not
  from the container command.
- In Compose, the `worker` service runs the compiled `dist/worker.js` from the
  production image (its HTTP healthcheck is disabled).

## Observability

TaskFlow has three independent signals: OpenTelemetry traces (optional, OTLP
export), a Prometheus text endpoint `/metrics` (protected), and Sentry error
events (optional). None of them is required for the API or worker to boot.

### Configuration

- Tracing is off unless `OTEL_ENABLED=true`; enabling it requires a valid
  `OTEL_EXPORTER_OTLP_ENDPOINT`. The SDK initializes in the first-imported
  bootstrap module (`src/shared/observability/register-api.ts` /
  `register-worker.ts`) before Express, pg, ioredis and BullMQ load, so
  auto-instrumentation hooks attach to the patched modules. Auto-instrumentation
  covers HTTP/Express, `pg`, and Redis; BullMQ has no maintained instrumentation
  package, so queues are instrumented manually: worker jobs run inside a
  CONSUMER span (`<queue>.<job>`) and W3C trace context travels in the job
  payload alongside the request context.
- Metrics are always collected in memory and rendered as Prometheus text
  (`text/plain; version=0.0.4`). The API serves `GET /metrics` outside `/api/v1`
  on its normal port; the worker (which has no Express server) starts a minimal
  HTTP listener on `WORKER_METRICS_PORT` (default `9464`) serving only
  `GET /metrics`. Both require `Authorization: Bearer $METRICS_TOKEN`. On the
  API, if `METRICS_ENABLED=false` or `METRICS_TOKEN` is unset the route falls
  through to `404`; on the worker the listener is not opened. Production
  validation requires `METRICS_TOKEN` (16+ non-placeholder chars) unless metrics
  are explicitly disabled.
- Sentry initializes when `SENTRY_DSN` is set. `tracesSampleRate: 0` and
  `enableOpenTelemetrySetup: false` leave tracing to OpenTelemetry. Sentry
  collects no cookies, headers, request/response bodies, query params, user
  info, database query data, queue payloads, or stack variables.
- Logs are structured JSON in production. Request and job correlation fields
  (`requestId`, `userId`, `organizationId`, `jobId`, `attempt`, `traceId`,
  `spanId`) are merged into every log record from AsyncLocalStorage.
- W3C `traceparent`/`tracestate` plus `requestId`/`userId`/`organizationId` are
  copied into BullMQ job `data.context` on enqueue when a context is active;
  workers restore both the trace parent and the request context around the job,
  so worker logs and spans join the originating API trace. Jobs enqueued outside
  a request context keep their original data shape (no `context` key).

### Log and error redaction

`src/shared/observability/redaction.ts` is shared by Winston and Sentry. It
recursively replaces values whose key is sensitive at any nesting depth:
passwords, tokens/token hashes, access/refresh tokens, authorization headers,
cookies/`set-cookie`, API keys, webhook/signing secrets, signatures, DSNs, and
encryption/private keys. Matching is case-insensitive and handles arrays,
nested objects and circular references. Never log raw request bodies, reset or
verification tokens, decrypted webhook secrets, or signed URLs; key-based
redaction cannot scrub secrets embedded in free-form message strings.

### Metric reference

| Metric | Type | Labels | Meaning |
| --- | --- | --- | --- |
| `taskflow_http_requests_total` | counter | `method`, `route`, `status` | Completed HTTP responses; unmatched paths use `route="unmatched"` (no raw URL cardinality). |
| `taskflow_http_request_duration_seconds` | histogram | `method`, `route`, `status` | Request latency in seconds (5ms–10s buckets). |
| `taskflow_db_pool_errors_total` | counter | `type` | `pool` socket/pool errors and `prisma` client errors. |
| `taskflow_db_pool_connections` | gauge | `state` (`total`, `idle`, `waiting`) | Current pg pool counts sampled at scrape time. |
| `taskflow_redis_errors_total` | counter | `source` (`cache`, `queue`) | Redis connection errors on the cache and BullMQ connections. |
| `taskflow_bullmq_jobs_total` | counter | `queue`, `status` (`completed`, `failed`) | BullMQ job outcomes. |
| `taskflow_bullmq_jobs_active` | gauge | `queue` | Jobs currently processing; decremented on completion/failure. |
| `taskflow_bullmq_job_duration_seconds` | histogram | `queue`, `status` | Active-to-terminal job duration. |
| `taskflow_webhook_deliveries_total` | counter | `event`, `outcome` (`success`, `failure`) | Webhook delivery attempts per endpoint outcome. |
| `taskflow_auth_failures_total` | counter | `reason` | Auth failures such as `invalid_credentials`, `invalid_access_token`, `refresh_token_reuse`, `invalid_verification_token`, `email_not_verified`. |

Metrics are **process-local**: each API instance and each worker instance keeps
its own counters/gauges, and a restart resets them. Scrape every replica (not a
single load-balanced endpoint) with the same `METRICS_TOKEN`; Prometheus should
label instances by `instance`/service discovery. Use rates/ratios in queries, not
raw counters, when more than one replica runs.

Scrape example:

```yaml
scrape_configs:
  - job_name: taskflow-api
    authorization:
      credentials: ${METRICS_TOKEN}
    static_configs:
      - targets: ['api-1:4000', 'api-2:4000']
  - job_name: taskflow-worker
    authorization:
      credentials: ${METRICS_TOKEN}
    static_configs:
      - targets: ['worker-1:9464']
```

Scrape every worker replica's `WORKER_METRICS_PORT` as well as each API replica.
The worker listener records queue, webhook-delivery, DB and Redis metrics in the
worker process; the API endpoint records HTTP, auth-failure, DB and Redis
metrics in the API process.

### Dashboards

Recommended panels (Prometheus/Grafana):

1. **API traffic and errors** — `sum by (route) (rate(taskflow_http_requests_total[5m]))`;
   5xx ratio `sum(rate(taskflow_http_requests_total{status=~"5.."}[5m])) / clamp_min(sum(rate(taskflow_http_requests_total[5m])), 1)`;
   4xx ratio by route.
2. **Latency** — p50/p95/p99 per route:
   `histogram_quantile(0.95, sum by (le, route) (rate(taskflow_http_request_duration_seconds_bucket[5m])))`.
3. **Readiness** — external probe success and latency for `/health/ready`
   (and `/health/live`); show `checks` status when non-200.
4. **Postgres pool and DB errors** — `taskflow_db_pool_connections` by instance
   and state, plus `rate(taskflow_db_pool_errors_total[5m])`.
5. **Redis errors** — `rate(taskflow_redis_errors_total[5m])` by source,
   alongside `/health/ready` Redis status.
6. **Queues/BullMQ** — active jobs, completed/failed rate, failed ratio,
   p95 job duration per queue, and BullMQ wait/delayed/oldest age via queue
   inspection or Redis exporter.
7. **Webhooks** — delivery success/failure rate by event, failure ratio, and
   unprocessed outbox age / failed job count (see runbook SQL).
8. **Auth failures** — `sum by (reason) (rate(taskflow_auth_failures_total[5m]))`;
   alert on credential stuffing and `refresh_token_reuse`.
9. **Traces** — request traces filtered by `service.name`, route, `traceId`,
   plus error spans from workers; link from logs using `traceId`.
10. **Host/resources/backups** — CPU, memory, disk usage, Postgres connections,
    Redis memory, backup job success and backup age (from your infrastructure
    monitoring).

### Alert thresholds

Tune after a staging baseline, but start with:

| Signal | Warning | Page / critical |
| --- | --- | --- |
| API 5xx ratio | > 1% over 5m | > 5% over 5m (or any sustained 5xx after deploy) |
| API latency | p95 > 750ms over 5m on a route | p95 > 1.5s over 5m, or p99 > 3s |
| Readiness | 1 failed probe | 3 consecutive failed probes or non-200 for 2m (ignore expected drain window) |
| Queue failures | failed ratio > 5% over 5m or any `project-metrics`/`emails` retry spike | failed jobs increasing continuously for 10m or any stalled/active job older than 10m |
| Queue backlog | wait > 500 or oldest waiting job > 5m | oldest waiting job > 15m or no completed jobs for 15m with pending work |
| Webhook failures | failure ratio > 10% over 15m or > 5 failures in 15m | outbox event unprocessed > 10m, delivery failures continuing after retries, or `outbox.sweep` not running |
| Auth failures | > 50/min or > 5× baseline | `refresh_token_reuse` > 0 (security), or invalid credentials > 300/min |
| DB pool/errors | waiting > 0 for 5m, total > 80% of `DATABASE_POOL_MAX`, any pool/prisma error rate > 0.1/s | pool exhausted/exhaustion errors, connection failures, or statement timeout spike |
| Redis errors | any `cache` error rate for 5m | `queue` errors or readiness Redis down for 1m (rate limits fail closed) |
| Disk / DB disk | > 80% used or < 20% free | > 90% used or Postgres disk full risk |
| Backup age | > 24h since successful backup | > 36h, backup job failed twice, or restore test overdue |
| Tracing/error pipeline | collector unreachable > 5m (warning only) | Sentry ingestion failing while production errors spike |

### Runbooks

- **High 5xx rate / new errors**: check the `status` and `route` labels in
  `/metrics` to find the failing surface, pull matching API logs by `requestId`,
  open the trace by `traceId`, and check Sentry for the exception and release.
  Confirm recent deploy, env/config changes, database health (`/health/ready`),
  and Redis/rate-limit store. If a deploy caused it, roll back; otherwise fix
  forward and keep the failing request id in the incident notes. Remember
  production responses hide internal messages, so logs/Sentry hold the cause.
- **High latency**: break down p95 by route; check `taskflow_db_pool_connections
  {state="waiting"}` and `taskflow_http_requests_total` traffic spikes. Slow
  queries hit `PG_STATEMENT_TIMEOUT_MS`; verify indexes and recent data growth.
  Check Redis cache errors (cache misses fall back to Postgres) and event-loop
  pressure from sync work. Scale API replicas or raise `DATABASE_POOL_MAX` only
  within Postgres connection limits.
- **Readiness failing**: `curl -sS http://<host>/health/ready`; a `503` with
  `checks.draining=true` is an expected rollout/shutdown drain. Otherwise inspect
  `checks.database`/`checks.redis`, container logs, Postgres/Redis availability,
  and credentials. Do not route traffic to non-ready instances.
- **Queue failures/stalled jobs**: check worker logs for `Job failed` (queue,
  jobId, message), Sentry, and BullMQ failed/waiting sets. For webhook outbox
  failures, use the webhook runbook below. Confirm the worker is running with
  `QUEUE_ENABLED=true`, Redis reachable, and `WORKER_CONCURRENCY` appropriate;
  restarting the worker is safe because retries and outbox rows are durable.
  For emails/project metrics, producers are best-effort (failed enqueue logs a
  warning; mutations still succeed).
- **Webhook delivery failures**: inspect
  `GET /api/v1/organizations/:orgId/webhooks/:id/deliveries` (filter by
  `status=FAILED`) or query `webhook_deliveries`/`outbox_events`. Check
  `lastError`: SSRF/URL validation, secret decryption (`secretEncrypted` /
  `WEBHOOK_ENCRYPTION_KEY`), endpoint non-2xx, or timeout. Verify the endpoint
  is active, subscribed to `task.done`, and publicly reachable on 80/443.
  Ensure the `webhooks` worker and `outbox.sweep` scheduler are running; events
  are retried with the same `x-taskflow-delivery` id, and already-succeeded
  endpoints are skipped. Never log or return decrypted secrets.
- **Auth failure spike**: group by `reason`. High `invalid_credentials` suggests
  credential stuffing; tighten `RATE_LIMIT_LOGIN_MAX` or block at ingress.
  Any `refresh_token_reuse` means a token family was revoked automatically;
  investigate session theft. `invalid_access_token` spikes can indicate expired
  client tokens or a key rotation; verify `JWT_ACCESS_SECRET` matches across
  replicas. Ensure `RATE_LIMIT_STORE=redis` so counters are shared.
- **Metrics/tracing missing**: `/metrics` returning `404` means
  `METRICS_ENABLED=false` or `METRICS_TOKEN` unset (in production config requires
  a token when enabled); `401` means the scrape token is missing/wrong. Restart
  after changing env. On the worker, confirm `/metrics` listens on
  `WORKER_METRICS_PORT`, metrics are enabled, and `METRICS_TOKEN` is set (the
  listener stays closed otherwise). For traces, confirm `OTEL_ENABLED=true`,
  `OTEL_EXPORTER_OTLP_ENDPOINT` is reachable from the pod, the startup log says
  `OpenTelemetry tracing started`, and the collector receives
  `service.name=taskflow-api` / `taskflow-worker`. For Sentry, confirm
  `SENTRY_DSN`, check the startup log, and verify events have no cookies,
  headers, bodies or query strings (redaction and data collection are disabled).
- **Database pool/disk/backups**: pool waiting/errors usually indicate long
  transactions or too many API replicas for `DATABASE_POOL_MAX` × Postgres
  `max_connections`; inspect `pg_stat_activity` and slow queries. Free disk
  before it fills; alert on >80%. Backup age: check the backup job/cron and
  storage; if backups are stale, take an immediate backup and perform a restore
  drill before the next production migration. M6 defines the deployment backup
  and restore procedure; never run a destructive migration without a fresh
  verified backup.

## Rate limiting

- `memory` is for dev/test only. `RATE_LIMIT_STORE=redis` stores counters in
  Redis using atomic Lua increment+expiry with separate key prefixes per
  limiter bucket (login, register, refresh, email, write).
- Two API instances share counters and limits. Redis unavailability logs a
  warning and fails closed with `503` / `code: SERVICE_UNAVAILABLE`; readiness
  independently reports Redis `down`.
- Test overrides (`RATE_LIMIT_LOGIN_MAX`, etc.) are read per request and still
  apply with either store.

## Membership cache

- Key: `membership:<organizationId>:<userId>`, value `{ id, role }`, TTL
  `REDIS_MEMBERSHIP_TTL_SECONDS` (default 60s). An organization index set
  (`membership:org:<organizationId>`) enables bulk invalidation.
- Only **positive** memberships are cached. A miss always reaches Postgres, so a
  newly invited user is never denied until the TTL expires.
- Invalidation happens on every membership mutation: invite, role change,
  member removal, organization create (owner), and organization delete (all
  members). The TTL is a backstop, not the correctness mechanism.
- Redis failures are logged and the read falls back to Postgres; tenant
  isolation still returns `404` for non-members. Failures never fail open.

## Queues and workers

| Queue | Producer | Job | Retry |
| --- | --- | --- | --- |
| `emails` | Registration, email change, resend, forgot-password, `POST /organizations/:id/members` | `verify-email`, `password-reset`, `invite` | 3 attempts, exponential 1s |
| `webhooks` | `PATCH /tasks/:id` transitioning to `DONE` (enqueues outbox dispatch + minute sweeper) | `outbox.dispatch`, `outbox.sweep` | `WEBHOOK_MAX_ATTEMPTS`, exponential 1s |
| `project-metrics` | Task create/update/delete | `recalculate` (deduped by project id) | 3 attempts, exponential 1s |
| `maintenance` | Worker startup scheduler (`0 * * * *`) | `cleanup` | 3 attempts, exponential 1s |

- Producers enqueue **after commit** and swallow errors: a queue outage must not
  roll back the mutation. Failures are logged as `Failed to enqueue ...`.
- Worker events are logged as `Job completed` / `Job failed` (queue, job id,
  message). Completed jobs are trimmed (100), failed jobs kept (500).
- Mail is sent through a provider adapter selected by `MAIL_PROVIDER`:
  `resend` or `ses` (with `MAIL_FROM` + `MAIL_API_KEY`) in production, and the
  console transport only in dev/test. Console logs contain only recipient and
  subject (`mail.sent (console transport)`), never the body or raw token.
- Maintenance cleanup runs hourly: deletes expired `auth_tokens` and removes
  `refresh_tokens`, `idempotency_keys`, and `webhook_deliveries` older than
  their retention windows (`REFRESH_TOKEN_RETENTION_DAYS`,
  `IDEMPOTENCY_RETENTION_DAYS`, `WEBHOOK_DELIVERY_RETENTION_DAYS`).
- Auth tokens are stored hashed and consumed atomically once; password reset
  revokes every refresh token for the user.

## Webhooks

Management API (all require `webhook:manage`: OWNER and ADMIN only):

| Method | Path |
| --- | --- |
| GET | `/api/v1/organizations/:organizationId/webhooks` |
| POST | `/api/v1/organizations/:organizationId/webhooks` |
| PATCH | `/api/v1/organizations/:organizationId/webhooks/:id` |
| DELETE | `/api/v1/organizations/:organizationId/webhooks/:id` |
| POST | `/api/v1/organizations/:organizationId/webhooks/:id/rotate-secret` |

- `task.done` is the only event. It fires when a task transitions from any
  status to `DONE` (`TODO → … → IN_REVIEW → DONE`; direct jumps are rejected by
  the transition guard).
- The secret is returned **once** on create and on rotate. Listings and updates
  never include it; it is stored as an AES-256-GCM envelope using
  `WEBHOOK_ENCRYPTION_KEY` and decrypted only in the worker at send time.
- Only public `http(s)` URLs on ports 80/443 are accepted. Loopback, private,
  link-local, metadata, multicast, and unspecified addresses (`localhost`,
  `127.0.0.1`, `10/8`, `172.16/12`, `192.168/16`, `169.254/16`, `[::1]`,
  `.local`, `.internal`, etc.), non-HTTP schemes, and other ports are rejected.
- Before every delivery attempt the sender resolves all A/AAAA records, rejects
  the attempt if any record is private/reserved, and connects to one pinned
  validated IP with the original Host header and TLS SNI. Redirects are not
  followed and response bodies are capped.
- `task.done` is written to `outbox_events` in the same transaction as the task
  update and audit rows. After commit the producer enqueues `outbox.dispatch`
  best-effort; a repeatable `outbox.sweep` job claims aged unprocessed events
  with `FOR UPDATE SKIP LOCKED` and retries them, so Redis loss cannot lose
  events.
- `webhook_deliveries` has one row per `(endpoint, outbox event)` and reuses the
  same `x-taskflow-delivery` id across retries. A successful endpoint is
  skipped on retry; failures record `attempts`, `responseStatus`, `responseBody`
  (truncated) and `lastError`.
- Delivery history is available at
  `GET /api/v1/organizations/:organizationId/webhooks/:id/deliveries`
  (`webhook:manage`), paginated and filterable by `status` and `event`.

### Signature verification

Request headers:

```
x-taskflow-event: task.done
x-taskflow-delivery: <delivery id>
x-taskflow-timestamp: <unix seconds>
x-taskflow-signature: sha256=<hex>
```

The signature is `HMAC_SHA256(secret, "<timestamp>.<raw body>")`. Verify against
the **raw** request body, before JSON parsing, and reject old timestamps to stop
replays:

```ts
import { createHmac, timingSafeEqual } from 'node:crypto';

const expected = `sha256=${createHmac('sha256', secret)
  .update(`${timestamp}.${rawBody}`)
  .digest('hex')}`;
const received = req.headers['x-taskflow-signature'] as string;

const valid =
  expected.length === received.length &&
  timingSafeEqual(Buffer.from(expected), Buffer.from(received));
```

### Inspecting deliveries and rotating secrets

```sql
SELECT id, "endpointId", event, status, "responseStatus", attempts,
       "lastError", "createdAt", "deliveredAt"
FROM webhook_deliveries
ORDER BY "createdAt" DESC
LIMIT 20;
```

`status` is `PENDING` until a terminal attempt outcome, `SUCCESS` on a 2xx,
and `FAILED` when the attempt errored or returned non-2xx. Retries reuse the
same delivery row and id and increment `attempts`; the outbox sweeper recovers
events whose enqueue was lost.

Legacy plaintext secrets (`secretEncrypted=false`) are never read by the worker.
Run `npm run webhooks:backfill-secrets` with `WEBHOOK_ENCRYPTION_KEY` set before
enabling delivery for migrated rows.

```bash
curl -X POST \
  -H "Authorization: Bearer $TOKEN" \
  "http://localhost:4000/api/v1/organizations/$ORG_ID/webhooks/$WEBHOOK_ID/rotate-secret"
```

The response contains the new secret (the old one stops verifying immediately)
and an audit row `webhook.secret_rotated`.

## Project metrics

- `GET /api/v1/projects/:id/metrics` returns
  `{ projectId, total, counts, completionRate, updatedAt }`.
- The counters are cached at `project:<projectId>:metrics` for
  `REDIS_PROJECT_METRICS_TTL_SECONDS` (default 300s) and recomputed by the
  `project-metrics` worker after every task create/update/delete.
- A cache miss recomputes synchronously and repopulates the key; a Redis outage
  falls back to Postgres.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `503` on `/health/ready` | `docker compose ps`; check `checks.database` vs `checks.redis`, and `checks.draining` during shutdown. |
| Cache never hits | `REDIS_ENABLED` is `true`, and the API log has no `Redis connection error` warnings. |
| Worker idle | `QUEUE_ENABLED=true`; the worker logs `Worker started` with every queue name. |
| Emails not sent | Invite the member again and look for `mail.sent` in the worker log; `emails` jobs retry 3 times. |
| Webhooks not delivered | Check `GET .../webhooks/:id/deliveries` (or `webhook_deliveries`); confirm the endpoint is active, not soft-deleted, has `task.done`, and inspect `outbox_events`/worker logs for sweeper or decryption/SSRF errors. |
| Redis CLI missing on host | `docker compose exec redis redis-cli ping` (expects `PONG`). |
| Job hangs / connection storm | Ensure `npm run worker` is a separate process; the API must not create BullMQ workers. |

Useful commands:

```bash
docker compose logs -f redis
docker compose exec redis redis-cli ping
docker compose logs -f worker
```

## Migration policy

TaskFlow uses Prisma migrations applied out-of-band by a release job before the
API/worker rollout (`npx prisma migrate deploy`). Migrations are append-only:
never edit an applied migration.

1. **Backup before migrate:** take a verified logical/physical backup of the
   target database (see the restore procedure below).
2. **Review the migration:** inspect
   `prisma/migrations/<ts>_*/migration.sql` before applying. Prefer backward-
   compatible changes (add columns/tables, backfill, then drop) so the previous
   code version can still run during a rolling rollout.
3. **Apply:** run `npx prisma migrate deploy` against the target database with
   `DATABASE_URL` from the secret manager.
4. **Rollout:** roll API and worker replicas after migration succeeds.
5. **Rollback / forward:** if migration fails, fix forward or revert the
   migration commit and re-deploy the previous image; do not manually edit
   applied migrations.

### Backup and restore procedure

```bash
# Logical backup (custom format, restorable with pg_restore)
PGPASSWORD=<password> pg_dump -h <host> -U <user> -d taskflow \
  -Fc -f taskflow-$(date +%Y%m%d%H%M%S).dump

# Restore into a fresh database
createdb -h <host> -U <user> taskflow_restore
PGPASSWORD=<password> pg_restore -h <host> -U <user> -d taskflow_restore -1 taskflow-<ts>.dump
npx prisma migrate deploy \
  --database-url postgresql://<user>:<password>@<host>:5432/taskflow_restore
```

Verify a restore can complete before relying on backups in production; schedule
regular backups and test restores periodically. Record the last successful
backup age as an alert signal (see alert thresholds). Full production manifests
(TLS ingress, probes, resource limits, secrets from a secret manager) live in
[docs/production-deployment.md](production-deployment.md).

## Database roles and audit immutability

TaskFlow enforces audit-log immutability at both the application and database
layers:

- **Application layer:** `activity_logs` has no create/update/delete endpoints.
  Rows are written only by services, in the same transaction as the underlying
  mutation (see `task.service.ts`). The `ActivityLog` model has no `updatedAt`
  and is never soft-deleted.
- **Database layer:** migration
  `prisma/migrations/20261226150000_add_db_roles_for_audit_immutability` creates
  two roles:
  - `taskflow_app` — the runtime API/worker role. Granted `SELECT, INSERT,
    UPDATE, DELETE` on all tables, then `UPDATE` and `DELETE` are **revoked on
    `activity_logs`**, leaving only `SELECT, INSERT`. The runtime can append
    audit rows but never alter or remove them.
  - `taskflow_migrator` — the owner role used to run `prisma migrate deploy`.
    Granted all privileges on all tables, sequences, and the `public` schema.

To run the runtime as `taskflow_app`, an operator sets a password on the role
and points `DATABASE_URL` at it; migrations continue to run as
`taskflow_migrator`. Re-applying the migration is safe (role creation is
guarded, grants are idempotent). New tables created after the migration are not
covered by the point-in-time `ALL TABLES` grant; re-run the grant statements
after adding tables.

Postgres RLS on tenant tables was considered and deferred (open question #6 in
the production-readiness plan). Row-level security can be added later as a
defense-in-depth layer using a session setting for `organizationId`, without
changing the application queries.

## Retention policy

| Data | Retention | Enforced by |
| --- | --- | --- |
| Activity logs | Indefinite (append-only audit) | Never deleted; soft-delete does not apply |
| Refresh tokens | `REFRESH_TOKEN_RETENTION_DAYS` (default 30) | Hourly maintenance cleanup |
| Idempotency keys | `IDEMPOTENCY_RETENTION_DAYS` (default 2) | Hourly maintenance cleanup |
| Webhook deliveries | `WEBHOOK_DELIVERY_RETENTION_DAYS` (default 30) | Hourly maintenance cleanup |
| Auth tokens (verify/reset) | Expired rows | Hourly maintenance cleanup (single-use, consumed) |

The hourly `maintenance` queue job (`cleanup`, cron `0 * * * *`) deletes expired
auth tokens and rows older than the configured retention windows. Retention is
configured through `REFRESH_TOKEN_RETENTION_DAYS`,
`IDEMPOTENCY_RETENTION_DAYS`, and `WEBHOOK_DELIVERY_RETENTION_DAYS` (see
`src/config/env.ts`).

Activity logs are intentionally kept forever as an immutable audit trail. If a
legal or regulatory requirement mandates activity-log retention limits in the
future, add a separate maintenance step that archives (not deletes) old rows
before any removal, and record the decision in `docs/decisions.md`.

## User data export and deletion

TaskFlow stores user data across `users`, `refresh_tokens`, `auth_tokens`,
`activity_logs`, `memberships`, `projects`, `tasks`, `comments`, `labels`,
`webhook_endpoints`, `webhook_deliveries`, and `outbox_events`. Because every
tenant-owned row carries an `organizationId` and every user-owned row carries a
user id, a full export or deletion can be scoped to a single user:

- **Export:** query each table for rows where `id = <userId>` (users) or where
  the row references the user (e.g. `activity_logs.actorId`,
  `memberships.userId`, `tasks.creatorId`). Return the raw rows; do not include
  password hashes or token hashes.
- **Deletion:** soft-delete is supported for tasks, projects, comments, labels,
  and organizations via `deletedAt`. For a full user deletion, delete the user
  row and cascade/clear related token, membership, and activity rows per your
  retention and legal-hold policy. Activity logs referencing the user as actor
  should be retained (anonymized, e.g. actor name redacted) to preserve the
  audit trail, consistent with the append-only design.

Frontend-facing prerequisites (token-in-memory + HttpOnly refresh cookie, CSP,
terms/privacy/cookie notice) live in the separate frontend application and are
documented in the product requirements; the backend enforces HttpOnly refresh
cookies and same-site session handling.

