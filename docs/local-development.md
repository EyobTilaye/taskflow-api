# Local Development

## Prerequisites

- Node.js 22 (matches CI)
- Docker (for the bundled PostgreSQL 17) or a local PostgreSQL 17
- npm

## Setup

```bash
docker compose up -d postgres redis
cp .env.example .env
npm install
npx prisma migrate deploy
npm run dev
```

- Docker Compose runs only Postgres and Redis. The API runs on the host under
  `npm run dev`.
- The Compose Postgres service is published on host port **55432** because a
  system PostgreSQL commonly owns `127.0.0.1:5432`. Use
  `DATABASE_URL=postgresql://postgres:postgres@localhost:55432/taskflow`.
- Inside Compose the service is still `postgres:5432`; the `postgres` hostname
  only resolves between containers.
- The app listens on `PORT` (`.env.example` sets `4000`; the code default is
  `3000`).

## Environment variables

| Variable | Default | Notes |
| --- | --- | --- |
| `DATABASE_URL` | — | Required. PostgreSQL connection string (`?sslmode=require` / `verify-full` enables TLS). |
| `DATABASE_POOL_MAX` | `10` | Maximum pg pool connections per process. |
| `PG_STATEMENT_TIMEOUT_MS` | `15000` | Per-statement Postgres timeout. |
| `DATABASE_SSL_MODE` | — | Optional override: `disable`, `require` or `verify-full`; otherwise URL `sslmode` wins. |
| `NODE_ENV` | `development` | `test` relaxes rate limits. |
| `PORT` | `4000` (`.env.example`) / `3000` (code) | Pick one and stay consistent. |
| `SHUTDOWN_TIMEOUT_MS` | `15000` | Drain budget for graceful API/worker shutdown before forced exit. |
| `JWT_ACCESS_SECRET` | — | Required in production: 32+ chars, not a placeholder. |
| `JWT_REFRESH_SECRET` | — | Required in production: 32+ chars, not a placeholder, and different from access. |
| `JWT_ACCESS_EXPIRY` | `15m` | Access-token lifetime. |
| `JWT_REFRESH_EXPIRY` | `7d` | Refresh-token lifetime. |
| `REQUIRE_EMAIL_VERIFICATION` | `false` | Reject login for unverified accounts when `true`; enable in production once mail is configured. |
| `APP_BASE_URL` | `http://localhost:4000` | Base URL used to build verification/reset links. |
| `MAIL_PROVIDER` | `console` | `console` (dev/test only), `resend`, or `ses` (production requires a real provider). |
| `MAIL_FROM` | — | Sender address; required when `MAIL_PROVIDER` is not `console`. |
| `MAIL_API_KEY` | — | Provider secret; required when `MAIL_PROVIDER` is not `console` (SES format `accessKeyId:secretAccessKey:region`). |
| `CORS_ORIGIN` | `http://localhost:3000` | Single allowed origin. |
| `BCRYPT_SALT_ROUNDS` | `12` | Higher = slower login and tests. |
| `RATE_LIMIT_STORE` | `memory` | `memory` for dev/test; production requires `redis` (shared counters, fail-closed `503 SERVICE_UNAVAILABLE` on Redis errors). |
| `RATE_LIMIT_WINDOW_MS` | `900000` | 15 minutes. |
| `RATE_LIMIT_LOGIN_MAX` | `5` | Per window. |
| `RATE_LIMIT_REGISTER_MAX` | `3` | Per window. |
| `RATE_LIMIT_REFRESH_MAX` | `30` | Per window. |
| `RATE_LIMIT_WRITE_MAX` | `120` | Per window. |
| `RATE_LIMIT_EMAIL_MAX` | `5` | Per window for verification/reset endpoints. |
| `IDEMPOTENCY_TTL_MS` | `86400000` | 24 hours. |
| `IDEMPOTENCY_MAX_KEY_LENGTH` | `255` | Max `Idempotency-Key` length. |
| `REDIS_URL` | `redis://localhost:6379` | Cache + BullMQ connection. |
| `REDIS_ENABLED` | `true` | `false` disables all cache reads/writes. |
| `REDIS_MEMBERSHIP_TTL_SECONDS` | `60` | Membership cache TTL. |
| `REDIS_PROJECT_METRICS_TTL_SECONDS` | `300` | Project metrics cache TTL. |
| `QUEUE_ENABLED` | `true` | `false` makes producers no-op and the worker exit. |
| `WORKER_CONCURRENCY` | `5` | Jobs processed in parallel per worker. |
| `WEBHOOK_TIMEOUT_MS` | `5000` | Per-delivery HTTP timeout. |
| `WEBHOOK_MAX_ATTEMPTS` | `5` | BullMQ attempts for `task.done` deliveries. |
| `WEBHOOK_ENCRYPTION_KEY` | — | Required in production: base64-encoded 32-byte key (`openssl rand -base64 32`). |
| `REFRESH_TOKEN_RETENTION_DAYS` | `30` | Keep expired refresh tokens this many days before cleanup. |
| `IDEMPOTENCY_RETENTION_DAYS` | `2` | Keep expired idempotency keys this many days before cleanup. |
| `WEBHOOK_DELIVERY_RETENTION_DAYS` | `30` | Keep webhook delivery history this many days. |
| `OTEL_ENABLED` | `false` | Enable OpenTelemetry traces; requires `OTEL_EXPORTER_OTLP_ENDPOINT`. |
| `OTEL_SERVICE_NAME` | — | Optional service name override (`taskflow-api`/`taskflow-worker`). |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | — | OTLP/HTTP base URL, e.g. `http://localhost:4318` (`/v1/traces` appended). |
| `METRICS_ENABLED` | `true` | Serve `/metrics` when a token is configured. |
| `METRICS_TOKEN` | — | Bearer token for `/metrics` (16+ chars; required in production when metrics are enabled). Without it the endpoint/worker listener is hidden. |
| `WORKER_METRICS_PORT` | `9464` | Port for the worker's protected `/metrics` listener. |
| `SENTRY_DSN` | — | Optional Sentry DSN for API/worker error reporting. |

New variables must be added to both `.env.example` and `src/config/env.ts`.

Webhook secrets are encrypted at rest with AES-256-GCM using
`WEBHOOK_ENCRYPTION_KEY` (production requires it). Local development/tests fall
back to a fixed non-production key so the suite runs without secrets. After
changing the key over existing rows or migrating legacy plaintext secret rows,
run `npm run webhooks:backfill-secrets` before starting the API/worker; the
worker refuses rows still marked `secretEncrypted=false`.

Environment values are validated with Zod when the app boots. Malformed URLs,
ports, durations, booleans and numbers fail in every environment, and the error
lists only the offending field names (never values, so secrets do not leak).
`NODE_ENV=production` additionally fails fast when `DATABASE_URL` is missing,
either JWT secret is missing/short/placeholder/identical, `RATE_LIMIT_STORE` is
not `redis`, `WEBHOOK_ENCRYPTION_KEY` is missing or not a valid 32-byte base64
key, `MAIL_PROVIDER` is `console`/invalid, `MAIL_FROM`/`MAIL_API_KEY` are
missing, or metrics are enabled without a non-placeholder `METRICS_TOKEN`.
`OTEL_ENABLED=true` requires a valid `OTEL_EXPORTER_OTLP_ENDPOINT`. See
`docs/decisions.md` #19, #20 and #24.

## Observability (local)

- `curl -H "Authorization: Bearer $METRICS_TOKEN" http://localhost:4000/metrics`
  (or `http://localhost:9464/metrics` for the worker) renders Prometheus text.
  With `METRICS_TOKEN` unset `/metrics` returns `404` (API) and the worker
  listener does not start.
- Set `OTEL_ENABLED=true` and `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318`
  with a local OTLP collector to export traces; API and worker log
  `requestId`/`jobId`/`traceId` fields for correlation.
- Set `SENTRY_DSN` to forward uncaught/5xx errors to Sentry; payloads pass
  through the same recursive redaction rules as logs.

## Auth email flows

- `POST /api/v1/auth/verify-email/request { email }` resends a verification
  link; `POST /api/v1/auth/verify-email/confirm { token }` verifies the address.
- `POST /api/v1/auth/forgot-password { email }` sends a reset link;
  `POST /api/v1/auth/reset-password { token, newPassword }` sets the password
  and revokes every refresh token.
- Tokens are single-use, stored only as SHA-256 hashes, and expire after 24h
  (verify) or 1h (reset). Email changes reset `isVerified` and issue a new link.
- With `MAIL_PROVIDER=console` (dev/test) `mail.sent (console transport)` is
  logged without the message body/token. With `QUEUE_ENABLED=false`, email
  messages are sent directly through the configured mailer.
- The worker registers an hourly maintenance cleanup for expired auth tokens
  and retained refresh/idempotency/webhook-delivery rows.

## Tests

Tests are integration-first and run against a **separate** database,
`taskflow_test`. `src/__tests__/setup.ts` forces `DATABASE_URL` onto it, and
every suite calls `assertTestDatabase()` to refuse non-test databases.

Create and migrate it once:

```bash
# Using the Docker postgres service
docker compose exec postgres createdb -U postgres taskflow_test
DATABASE_URL=postgresql://postgres:postgres@localhost:55432/taskflow_test \
  npx prisma migrate deploy
```

Alternatively set `TEST_DATABASE_URL` to an explicit test database.

```bash
npm test                                   # full suite
npx vitest run src/__tests__/integration/occ.test.ts   # one file
```

Rate limits are relaxed under `NODE_ENV=test`; test/hook timeouts are 30s
because of bcrypt cost 12.

## Production deployment

Production manifests (separate API and worker, private Postgres/Redis, TLS
ingress, probes, resource limits, secrets from a secret manager), migration
policy, and the backup/restore procedure live in
[docs/production-deployment.md](production-deployment.md). The post-deploy
smoke test is `npm run smoke` (requires `SMOKE_BASE_URL` or `--base-url`).

## OpenAPI

```bash
npm run openapi:generate   # writes docs/openapi.json from src/docs/openapi.ts
```

Never hand-edit `docs/openapi.json`. CI regenerates it and fails on drift.

## Tooling gotchas

- TypeScript is pinned through npm aliases (`@typescript/typescript6`,
  `@typescript/native`). Do not upgrade majors casually.
- `noUnusedLocals` / `noUnusedParameters` are on: prefix intentional unused
  bindings with `_`.
- ESLint has `@typescript-eslint/no-explicit-any` disabled, but avoid adding
  `any`.
- Prettier: single quotes, width 100, trailing commas, LF.
- `.husky/` is in `.gitignore`, so the pre-commit `lint-staged` hook is not
  shared with other clones. Rely on CI (`typecheck`, `lint`, `test`, `build`).
- `dist/` and `src/generated/prisma/` are build outputs — do not edit or commit.
