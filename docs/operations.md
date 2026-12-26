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
