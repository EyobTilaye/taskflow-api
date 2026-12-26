# Agent Instructions — TaskFlow

This file is read at the start of every session. Follow it unless the user
explicitly says otherwise.

## What this is

Multi-tenant project-management REST API: organizations → projects → tasks →
comments, with RBAC, an append-only audit log, and optimistic concurrency.

## Stack & versions (do not casually upgrade)

Node 22 · TypeScript (pinned via npm alias to `@typescript/typescript6`; also
`@typescript/native`) · Express 5 · Prisma 7 + `@prisma/adapter-pg` ·
PostgreSQL 17 · Zod 4 · Vitest 4 · Winston. Do not bump TS/Prisma majors as a
side effect of another task.

## Layout

- `src/app.ts` — middleware pipeline; `src/server.ts` — listen + shutdown.
- `src/routes/v1.ts` — mounts every module router under `/api/v1`.
- `src/modules/<feature>/` — `*.dto.ts`, `*.routes.ts`, `*.controller.ts`,
  `*.service.ts`, `*.repository.ts`, `*.type.ts`.
- `src/shared/` — middleware, auth/permissions, utils, types.
- `prisma/schema.prisma` — canonical schema. `src/lib/prisma.ts` — client + pool.

## Request lifecycle (order matters)

requestId → helmet/cors → body parsers → `/api/v1` router → module router →
`authenticate` → tenant resolver (`requireOrgMembership` / `resolve*Tenant`) →
`requirePermission` → `idempotency` (creates) → `validate(Zod)` → controller →
service → repository → Prisma → `sendSuccess`/`sendError` → `errorHandler`.

## Adding a vertical slice (recipe)

1. `*.dto.ts` — Zod schemas (`.strict()` for writes).
2. `*.type.ts` — domain types (do not leak Prisma types to the API).
3. `*.repository.ts` — Prisma only; accept an optional transaction client.
4. `*.service.ts` — business rules, authorization, transactions.
5. `*.controller.ts` — req → service → `sendSuccess`/`sendCreated`/`sendNoContent`.
6. `*.routes.ts` — auth + tenant + permission + validate, in that order.
7. Mount in `src/routes/v1.ts` under the correct resource prefix.
8. Add integration tests in `src/__tests__/integration/`.
9. Update `src/docs/openapi.ts`, regenerate `docs/openapi.json`, update the docs index.

## Non-negotiable invariants

- Every org-scoped route MUST resolve membership via
  `src/shared/middleware/tenant.ts` before touching data. Never trust ids from
  the client.
- Authorize with `PERMISSIONS` + `can()`. Never compare role strings in
  handlers. Hierarchical rules `can()` cannot express (owner immutability; only
  the owner may promote to / remove an ADMIN) stay explicit and documented.)
- Foreign and missing resources both return **404**, never 403 (no enumeration).
- Soft delete: every query filters `deletedAt: null`. Use the `IncludingDeleted`
  resolvers only for restore / permanent delete.
- Task updates MUST use `updateWithVersion` with a client-supplied `version`;
  never plain `update`. Stale write → `StaleVersionError` (409, `STALE_VERSION`).
- Mutations that change audited fields MUST write `ActivityLog` in the SAME
  `$transaction` as the mutation.
- Never return `password`, `tokenHash`, or other secrets. Strip with rest
  destructuring.
- Creates that are safe to retry SHOULD use `idempotency()`.

## API conventions

- Everything under `/api/v1`. Collections nest under their parent; item routes
  are flat. Resource names are plural.
- Respond ONLY via `src/shared/utils/response.ts` helpers — never `res.json`
  directly.
- Throw `AppError` subclasses (`NotFoundError`, `ConflictError`, …) and let
  `errorHandler` shape the body. Do not format errors in controllers.
- Validate input with Zod DTOs + `validate(schema[, 'query' | 'params'])`.
- Lists use `buildPaginatedResponse`; cap `limit` at 100.
- `PATCH` = partial (tasks), `PUT` = full replace; `POST /:id/archive|restore`
  for lifecycle; `DELETE` removes; deletes return `204`.
- Error bodies carry `code`, `message`, `errors`, `timestamp`, `requestId`.

## Data & migrations

- Edit `prisma/schema.prisma`, then `npx prisma migrate dev --name <change>`.
  Never `db push`. Never edit an applied migration.
- Partial indexes / raw SQL Prisma cannot express live in migration SQL only.
- Prisma access belongs in repositories. `task.service` uses
  `prisma.$transaction` intentionally for atomic audit. Do not call `pool.end()`
  (the adapter owns the pool).

## Config & env

- Read config ONLY via `src/config/env.ts` (`config.*`), not `process.env` in
  feature code.
- New env var → add to `config/env.ts` with a fallback AND `.env.example`.
- Never commit `.env*`. `.env.example` uses `PORT=4000`; the code default is
  `3000`. Compose runs only Postgres (host port `55432`) and Redis; the API and
  worker run on the host or from the Dockerfile.

## Testing

- Integration-first: `src/__tests__/integration/`. Call `assertTestDatabase()`
  in `beforeAll`; use the shared `helpers.ts` fixtures.
- Tests run against `taskflow_test` (forced by `src/__tests__/setup.ts`). Create
  and migrate it once (see `docs/local-development.md`).
- Rate limits are relaxed under `NODE_ENV=test`. Timeouts are 30s (bcrypt 12).
- Before committing: `npm run typecheck && npm run lint && npm test`.

## Tooling / do not touch

- Generated/build outputs: `dist/`, `src/generated/prisma/`, `docs/openapi.json`
  (regenerate with `npm run openapi:generate`).
- `@typescript-eslint/no-explicit-any` is intentionally OFF; do not add `any` anyway.
- `noUnusedLocals` / `noUnusedParameters` are ON — prefix intentional unused
  bindings with `_`.
- Prettier: single quotes, width 100, trailing commas, LF.
- Gotcha: `.husky/` is in `.gitignore`, so the pre-commit hook is NOT shared.

## Commits & workflow

- Conventional commits: `feat(scope):`, `fix(scope):`, `docs:`, `refactor(scope):`.
- One slice per session/commit (see `docs/implementation-playbook.md`).
- Branch off `main`; open a PR. Keep the suite green.

## Documentation

- Full rules: `docs/conventions.md`. Index: `docs/README.md`.
- kebab-case filenames; update the index on every add/move/remove.
- Sources of truth: `prisma/schema.prisma`, `src/docs/openapi.ts`,
  `docs/plans/active/`. Completed plans are historical.

## Known debt — do not "fix" silently

- Cache invalidation is best-effort: a failed Redis delete can serve a stale
  membership until its 60s TTL, and read-after-invalidate can briefly
  repopulate a stale value.
- Webhook delivery is at-least-once: if an endpoint returns 2xx but the worker
  crashes before persisting SUCCESS, a retry sends the same delivery id again;
  endpoints already marked SUCCESS are skipped.
- The outbox sweeper can race a delayed BullMQ retry for the same event; the
  unique delivery row is reused, but a rare duplicate POST with the same
  `x-taskflow-delivery` id is possible when both paths run concurrently.
- Idempotency replay is persisted before the response is flushed.
- Metrics are process-local Prometheus text and reset on restart; scrape every
  API replica (`/metrics` on the API port) and every worker replica
  (`WORKER_METRICS_PORT`). There is no cross-instance aggregation or OTLP
  metrics export.
- OTel trace export is opt-in (`OTEL_ENABLED=true` + OTLP endpoint) and only
  boots via `register-api.ts`/`register-worker.ts` imported first in
  `server.ts`/`worker.ts`; direct app imports (tests) do not start tracing.
  BullMQ workers use manual CONSUMER spans (no maintained instrumentation
  package); queue producers only propagate the active trace context in job
  data and do not create a separate producer span.
- Sentry captures errors only (`tracesSampleRate: 0`, OTel owns traces); shared
  logger/Sentry redaction is key-based, so secrets embedded in free-form
  messages or URLs are not scrubbed.
- Docs (`system-design.md`, `database-design.md`, `openapi.json`) can drift.
