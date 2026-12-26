# Decision Log

Short, ADR-style records of the significant technical choices in TaskFlow. Each
entry states the decision, the alternatives considered, and the consequences.
When code and this log disagree, the code wins — then update this file.

---

## 1. Layered vertical slices

**Decision:** Each feature is a module with `dto → routes → controller → service
→ repository → type`, wired in `src/routes/v1.ts`.

**Alternatives:** MVC, active record, hexagonal/ports-and-adapters, CQRS,
single-file handlers.

**Consequences:** Clear separation and testability; more boilerplate per feature.
Authorization is enforced in middleware and re-checked in services.

---

## 2. Express 5

**Decision:** Express 5 as the HTTP framework.

**Alternatives:** Fastify (schema-first, faster), NestJS (DI/structure), Hono,
Koa.

**Consequences:** Ubiquitous and familiar; fewer built-in structure guarantees
than Nest, less built-in schema validation than Fastify. Express 5's `req.query`
getter required a workaround in `validate.ts`.

---

## 3. Prisma 7 with the pg driver adapter and an explicit pool

**Decision:** Prisma Client using `@prisma/adapter-pg` with a `pg.Pool`.

**Alternatives:** Prisma's built-in connection handling, Drizzle, Kysely, raw
`pg`, TypeORM.

**Consequences:** Type-safe queries and migrations with control over the pool;
the adapter owns the pool lifecycle, so never call `pool.end()` yourself.

---

## 4. UUID primary keys

**Decision:** UUIDs for all primary keys.

**Alternatives:** Auto-increment integers, ULID, UUIDv7.

**Consequences:** Non-enumerable, distributed-friendly ids; larger indexes and
worse write locality than sequential ids. UUIDv7 is the modern compromise.

---

## 5. Shared-schema multi-tenancy

**Decision:** One schema; every tenant-owned row carries `organizationId`.

**Alternatives:** Schema-per-tenant, database-per-tenant.

**Consequences:** Simple, cheap, single migration path; requires strict
discipline so no query misses its tenant filter. Isolation is enforced by
`src/shared/middleware/tenant.ts`.

---

## 6. Tenant resolution in middleware; 404 for foreign resources

**Decision:** Membership is resolved in middleware before handlers run. A
non-member receives the same 404 as an unknown id.

**Alternatives:** Per-handler ownership checks; 403 to signal "exists but
forbidden".

**Consequences:** Prevents resource enumeration across tenants; costs one
membership lookup per request (no cache yet). Members lacking a permission still
get 403 from `requirePermission`.

---

## 7. Centralized RBAC

**Decision:** A single `PERMISSIONS` map and role→permission matrix in
`src/shared/auth/permissions.ts`, checked via `can()`.

**Alternatives:** Inline role-string checks, CASL/policy engines, DB-stored
permissions.

**Consequences:** One source of truth and testable rules; coarse-grained (no
per-resource ownership beyond explicit author checks). Hierarchical rules
(owner role is immutable; only the owner may promote someone to ADMIN or remove
an ADMIN) remain explicit documented checks in `organization.service.ts`, since
`can()` answers only flat role→permission queries.

---

## 8. JWT access token + rotating refresh token stored as a hash

**Decision:** Short-lived JWT access tokens; refresh tokens persisted (hashed
with SHA-256) in `refresh_tokens`, rotated on use, with token-family reuse
detection. Browser clients get the refresh token in an `HttpOnly; Secure;
SameSite=Strict` cookie scoped to `/api/v1/auth`; API/mobile clients may send it
in the body.

**Alternatives:** Fully stateless JWTs, server sessions, OAuth/OIDC, PASETO.

**Consequences:** Stateless verification for access tokens while still allowing
refresh revocation. Rotation detects theft. Requires a DB check on refresh and
handles the concurrent-refresh race with a conditional revoke.

---

## 9. bcrypt with cost 12

**Decision:** Hash passwords with bcrypt, cost factor 12.

**Alternatives:** Argon2id, scrypt, different cost.

**Consequences:** Reasonable default resistance; Argon2id is the modern
recommendation. Cost 12 makes tests slow, hence 30s timeouts.

---

## 10. Optimistic concurrency for tasks

**Decision:** Every task carries a `version`; updates require the expected
version and use a conditional `updateMany` (`WHERE version = ?`), incrementing
on success. Stale writes return 409 `STALE_VERSION`.

**Alternatives:** Pessimistic `SELECT … FOR UPDATE`, serializable isolation,
last-write-wins, ETags.

**Consequences:** No locks held and reads scale; clients must retry on 409. A
re-read is needed to report `currentVersion`. Status/permission checks run
outside the transaction (small TOCTOU window); later closed for task updates
in #22.

---

## 11. Audit log written in the same transaction

**Decision:** `ActivityLog` rows are appended in the same `$transaction` as the
mutation that produced them; the repository exposes no update/delete.

**Alternatives:** Async events/queue, DB triggers, CDC.

**Consequences:** Atomicity — no "changed but not audited" state. Costs write
amplification and couples audit to the mutation. No retention/immutability at the
storage layer yet.

---

## 12. Soft delete with a partial unique index

**Decision:** Rows use `deletedAt`; queries filter `deletedAt: null`. Archived
projects release their `(organizationId, key)` via a partial unique index
(`WHERE "deletedAt" IS NULL`), defined in migration SQL because Prisma cannot
model partial indexes.

**Alternatives:** Hard delete, a separate `archived` flag, tombstone events.

**Consequences:** Recoverable and auditable; every query must remember the
filter, and the index lives outside `schema.prisma` (a drift risk).

---

## 13. Idempotency keys in PostgreSQL

**Decision:** `POST` creates may carry an `Idempotency-Key`; the request hash and
successful response are stored per user with a TTL and replayed on repeat.
Conflicting reuse returns 409.

**Alternatives:** Redis-backed keys, no idempotency, gateway-level dedupe.

**Consequences:** Durable replay across restarts; a DB write per successful
mutation, and the record is persisted after the response is sent (narrow gap).

---

## 14. Offset pagination

**Decision:** `page`/`limit` with a shared envelope and a hard cap of 100.

**Alternatives:** Cursor/keyset pagination, `Link` headers.

**Consequences:** Simple and supports page jumps; degrades at high offsets and
can drift when rows are inserted during traversal. Cursor pagination is the
scalable option.

---

## 15. In-memory rate limiting

**Decision:** `express-rate-limit` with per-route buckets (strict on auth,
moderate on writes).

**Alternatives:** Redis/DB-backed store, API-gateway limits.

**Consequences:** No extra infrastructure; limits are per-process and therefore
wrong under horizontal scaling. Redis-backed storage is Phase 3.

---

## 16. Versioned API with a response envelope

**Decision:** Everything under `/api/v1`, with a uniform envelope
(`success`, `message`, `data`, `timestamp`, optional `requestId`) and
machine-readable error `code`s.

**Alternatives:** No versioning, header-based versioning, bare resources,
JSON:API, RFC 7807 problem+json.

**Consequences:** Predictable clients and errors; non-standard envelope and some
payload overhead. Versioning migration previously fixed auth middleware leaking
across unversioned paths.

---

## 17. Validation at the edge with Zod

**Decision:** Zod DTOs validated by `validate()` middleware before controllers;
validated data replaces the raw input.

**Alternatives:** class-validator, Joi, service-layer validation, trusting the DB.

**Consequences:** Fail-fast, typed, sanitized input; rules can duplicate DB
constraints and outputs still cross the Prisma/domain boundary with `any` in
places.

---

## 18. Documentation layout and sources of truth

**Decision:** `docs/` holds reference docs and plans; `docs/README.md` is the
index; plans split into `active/` and `completed/`; filenames are kebab-case.
`prisma/schema.prisma` and `src/docs/openapi.ts` are canonical, with
`database-design.md` and `openapi.json` derived.

**Alternatives:** No docs, wiki, issues/Projects for plans, ADR-only.

**Consequences:** Discoverable, durable context; requires discipline to prevent
drift (CI checks `openapi.json`, conventions enforce the rest).

---

## 19. Production config validation, graceful shutdown, slim runtime image

**Decision:** `src/config/env.ts` Zod-validates all env values at boot and
applies stricter production rules (required `DATABASE_URL`, distinct 32+ char
non-placeholder JWT secrets, `RATE_LIMIT_STORE=redis`, valid 32-byte base64
`WEBHOOK_ENCRYPTION_KEY`). Validation errors list field names only. The pg pool
is bounded (`DATABASE_POOL_MAX`) with `PG_STATEMENT_TIMEOUT_MS` and optional TLS
(`DATABASE_SSL_MODE` or URL `sslmode`). On signals the API flips readiness to
draining, drains HTTP connections within `SHUTDOWN_TIMEOUT_MS`, then closes
queues/Redis/Prisma; the worker applies the same deadline. The `Dockerfile` is
multi-stage, runs as non-root `node`, ships production dependencies only, and
migrates out-of-band.

**Alternatives:** Lazy env reads with non-null assertions, default dev secrets in
production, unlimited pg pools, `process.exit` immediately on signal, single-stage
root image with dev dependencies.

**Consequences:** Misconfigured deployments fail fast without leaking values;
in-flight requests finish on deploy and load balancers stop routing during
drain. Requires a release job for `prisma migrate deploy` (runtime image omits
the Prisma CLI) and production env to supply the required secrets/store config.
Shutdown window is capped by `SHUTDOWN_TIMEOUT_MS`; longer requests are cut off.

---

## 20. Single-use auth tokens and provider-backed email

**Decision:** Email verification and password reset use an `auth_tokens` table
storing only SHA-256 hashes of random 32-byte tokens, with a type, expiry, and
single-use `usedAt` consumed via conditional update inside the same transaction
as the user mutation. Password reset revokes all refresh tokens. Public
verification/reset requests always return a generic response to prevent account
enumeration. Mail goes through a `Mailer` interface (`console` outside
production only; `resend` or `ses` with `MAIL_API_KEY` in production). Raw
tokens transiently exist in queue job payloads but are never logged. An hourly
BullMQ maintenance job deletes expired auth tokens and old refresh tokens,
idempotency keys, and webhook deliveries per retention settings.

**Alternatives:** Verification codes stored in plaintext, session-only email
verification, SMTP transport, unbounded expired-token tables.

**Consequences:** Links are single-use, expire, and survive queue retries; no
plaintext token is recoverable from the database. Requires a configured mail
provider in production (`MAIL_PROVIDER`, `MAIL_FROM`, `MAIL_API_KEY`) and a
running worker for the maintenance schedule. Users can request a new link if
delivery failed.

---

## 22. Task update re-checks authorization and transitions inside the OCC transaction

**Decision:** `task.service.ts#updateTask` re-reads the task + project, the
actor's current membership/role, assignee membership, and the status transition
inside the same `prisma.$transaction` as `updateWithVersion` and the audit
writes. The middleware-resolved membership is treated as a routing snapshot
only; removed members get 404 (foreign/missing), and freshly downgraded roles
get 403 before any write.

**Alternatives:** Keep pre-transaction guards and rely on the version guard
only (leaves role revocation / stale-transition windows), serialize with table
locks, repeat all checks in controllers.

**Consequences:** A concurrent membership removal, role downgrade, or status
change cannot slip through a stale request snapshot, and a stale version still
returns 409 with no audit row. Adds a few indexed reads per update inside the
transaction, which is small compared with the safety guarantee.

---

## 23. Encrypted webhook secrets, transactional outbox, and pinned SSRF sends

**Decision:** Webhook signing secrets are stored as AES-256-GCM envelopes
(`v1:<keyId>:<iv>:<tag>:<ciphertext>`) using `WEBHOOK_ENCRYPTION_KEY`;
`secretEncrypted` marks migrated rows and a backfill script encrypts legacy
plaintext rows. `task.done` events are written to an `OutboxEvent` inside the
task-update transaction; dispatch is enqueued after commit best-effort and a
repeatable worker sweeper claims aged unprocessed rows with
`FOR UPDATE SKIP LOCKED`. One `WebhookDelivery` row per `(endpoint, outbox
event)` keeps a stable `x-taskflow-delivery` id across retries. Delivery uses
`node:http(s)` with all DNS A/AAAA answers validated, the connection pinned to
one validated IP while preserving Host/SNI, no redirect following, ports 80/443
only, and capped response bodies. Secrets are decrypted only at send time and
rotated secrets are re-encrypted.

**Alternatives:** Plaintext secrets, fire-and-forget Redis-only queues,
recreating delivery rows per attempt, relying on `fetch` without pinning,
custom SNI/HTTP clients.

**Consequences:** Redis loss or worker crashes no longer lose events and
retries keep one delivery id; missing or wrong `WEBHOOK_ENCRYPTION_KEY` fails
closed in production, and legacy rows require running
`npm run webhooks:backfill-secrets`. DNS names are validated at connect time
rather than create time, so a hostname that later resolves privately fails the
delivery instead of being accepted forever.

---

## 24. OpenTelemetry traces, protected Prometheus metrics, and Sentry errors

**Decision:** OpenTelemetry initializes via first-import bootstrap modules
(`register-api.ts` / `register-worker.ts`) before Express, pg, ioredis, or
BullMQ load, using auto-instrumentation for HTTP/Express, pg and Redis and
manual CONSUMER spans for BullMQ workers. Job payloads carry a `context` object
with W3C `traceparent`/`tracestate` plus `requestId`/`userId`/`organizationId`
only when a request context exists; workers restore both the OTel parent context
and `RequestContext` around the job, and logs merge the correlation ids.
Metrics use an in-process Prometheus text registry: the API serves `/metrics`
outside `/api/v1` and the worker starts a minimal listener on
`WORKER_METRICS_PORT`; both require `METRICS_TOKEN` bearer auth (constant-time
hash comparison) and stay hidden/disabled without a token. Sentry handles error
events only (`tracesSampleRate: 0`, `enableOpenTelemetrySetup: false`, minimal
data collection) so it does not compete with OTel tracing. Logger and Sentry
share recursive key-based redaction for secrets, tokens, cookies, auth headers
and keys.

**Alternatives:** Sentry performance tracing, OTel metrics SDK + OTLP metrics
exporter, a third-party metrics agent/sidecar, relying only on access logs,
unauthenticated `/metrics` bound to localhost only.

**Consequences:** Traces join API requests to queue jobs and worker logs; OTLP
export is opt-in and requires a collector endpoint. Metrics are process-local
and reset on restart, so Prometheus must scrape every API and worker replica
(or the metrics must be moved into OTel metrics later). Sentry has no
performance/trace data and key-based redaction cannot scrub secrets embedded in
free-form messages. Production config requires `METRICS_TOKEN` unless metrics
are explicitly disabled, and `OTEL_ENABLED=true` requires an OTLP endpoint.

---

## 25. CI/CD, deployment, and out-of-band migrations

**Decision:** CI runs typecheck, lint, test, build, OpenAPI drift check,
dependency audit (`npm audit --audit-level=high`), Docker build, Trivy
vulnerability scan, and SBOM generation; images push to GHCR on main/tags.
Dependabot keeps npm and GitHub Actions dependencies current, with Prisma 7
pinned by design (no `>=8` upgrades outside a deliberate migration). A separate
deploy workflow runs a pre-deploy smoke test (readiness, auth, organization,
project, task create/read), then deploys staging automatically on main and
production on manual approval. The release job runs `npx prisma migrate deploy`
against the target database before rolling out the API and worker, which are
separate deployable units (worker starts `node dist/worker.js`). Production
manifests use TLS ingress, liveness/readiness/startup probes, resource limits,
non-root containers, and secrets from a secret manager — never default dev
credentials. Migrations follow expand/contract with a verified backup before
migrate, fix-forward-or-revert rollback, and a documented restore procedure.

**Alternatives:** Single deploy pipeline for API+worker, in-container
migrations, bundled OTLP metrics export, third-party CD, no pre-deploy smoke
test.

**Consequences:** Schema changes are safe to review and apply out-of-band;
rolling restarts never run migrations; production deploys are gated on smoke
tests and a real backup. Dependabot/Trivy surface vulnerabilities but breaking
dependency upgrades (notably Prisma 8) require explicit opt-in. Deploy targets
are placeholders to be wired to a concrete cluster (K8s/ECS/Compose-prod).

---

## 26. Audit immutability, data retention, and user data lifecycle

**Decision:** Activity logs are append-only at both the application and
database layers. There are no activity-log create/update/delete endpoints, and
migration `20261226150000_add_db_roles_for_audit_immutability` creates a
`taskflow_app` runtime role that may `SELECT, INSERT` on `activity_logs` but not
`UPDATE` or `DELETE`, while `taskflow_migrator` owns the schema for migrations.
The hourly maintenance job enforces retention for refresh tokens, idempotency
keys, webhook deliveries, and expired auth tokens; activity logs are kept
indefinitely. User data export/deletion is scoped by user id across all tenant
tables; activity logs referencing a deleted user are retained (actor anonymized)
to preserve the audit trail. Postgres RLS on tenant tables is documented as a
deferred defense-in-depth option.

**Alternatives:** Soft-delete activity logs, rely on application-layer
immutability only, enable RLS now, delete activity logs on user deletion.

**Consequences:** Audit evidence survives application bugs and compromised
runtime credentials (DB-layer revoke). Retention is automatic and configured.
User deletion requires care to preserve audit logs while removing personal data.
RLS adds defense-in-depth later without changing queries.

