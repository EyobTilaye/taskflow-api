# TaskFlow API - System Design Document

> Version: 1.1
> Author: Eyob
> Last verified: 2026-12-06 (Phase 3).
>
> This document explains the architecture and the reasoning behind it. It is
> kept in sync with `main`; when it disagrees with the code, the code wins.
> Canonical schema: `prisma/schema.prisma`.

---

# 1. Project Overview

## Vision

TaskFlow is a multi-tenant project management platform where organizations can manage projects, tasks, members, and collaboration in a secure and scalable way.

The backend follows modern backend engineering practices:

- REST API
- Feature-based architecture
- Clean Architecture principles
- Repository Pattern
- Service Layer
- Prisma ORM
- PostgreSQL
- Docker

---

# 2. Project Goals

This project has two goals.

## Product Goal

Build a production-ready project management platform.

## Learning Goal

Demonstrate professional backend engineering skills including:

- API Design
- Database Design
- Authentication
- Authorization
- Business Logic
- Testing
- Docker
- CI/CD
- Clean Code
- Documentation

---

# 3. Core Features (Version 1)

Authentication

- Register
- Login
- Refresh Token
- Logout

Organizations

- Create organization
- Invite members
- Manage members

Projects

- Create project
- Update project
- Archive project

Tasks

- Create task
- Assign task
- Update task
- Delete task

Comments

- Comment on task
- Edit or soft-delete your own comment
- Owner/Admin moderation of any comment

Labels

- Create, rename, recolor, and soft-delete labels per organization
- Attach and detach labels on tasks (many-to-many)
- Filter tasks by label

Activity Log

- Record important events

---

# 4. Future Features

Not included in Version 1.

- Notifications
- File Uploads
- Calendar
- AI Assistant
- Email Service
- Analytics
- Time Tracking

---

# 5. High-Level Architecture

```text
Client
│
▼
Express Routes → Controllers → Services → Repositories → Prisma ORM → PostgreSQL
                                  │
                                  ├── Redis         (membership + metrics cache)
                                  │
                                  └── BullMQ queues (best-effort producers)
                                            │
                                            ▼
                                   Worker process (npm run worker)
                                   ├── emails          → Mailer (console in Phase 3)
                                   ├── webhooks        → active endpoints, HMAC-signed
                                   └── project-metrics → recompute cached counters
```

Each layer has one responsibility.

The API stays request/response only. Slow or failure-prone side effects (invite
mail, outbound webhooks, metrics recalculation) are handed to Redis-backed
queues after the database transaction commits; a separate worker process runs
the consumers. Redis is optional: when it is unavailable the API falls back to
Postgres and keeps serving, and producers skip enqueueing (see
[operations.md](operations.md)).

---

# 6. Why This Architecture?

## Routes

Purpose

Map HTTP endpoints to controllers.

Routes should never contain business logic.

---

## Controllers

Purpose

Handle HTTP requests and responses.

Responsibilities

- Read request
- Validate request
- Call service
- Return response

Controllers should never talk directly to the database.

---

## Services

Purpose

Contain business logic.

Examples

- Can this user create a project?
- Can this member assign tasks?
- Is this project archived?

Services coordinate the application.

---

## Repositories

Purpose

Perform database operations.

Examples

- Find project by ID
- Create task
- Update user

Repositories know Prisma.

Services do not.

---

## Prisma

Purpose

Translate repository operations into SQL.

---

## PostgreSQL

Stores application data.

---

# 7. Multi-Tenant Design

One user may belong to many organizations.

Example

Eyob

├── Startup
│ Owner
└── Freelance Team
Admin

Therefore:

User

↓

Membership

↓

Organization

Instead of

User

↓

Organization

This gives flexibility and scalability.

---

# 8. Core Entities

User

Represents a person using the platform.

---

Organization

Represents a company or team.

---

Membership

Connects users and organizations.

Stores roles.

---

Project

Collection of related tasks.

---

Task

Represents work to be completed.

Stores:

- Creator
- Assignee
- Status
- Priority
- Due Date

---

Comment

Discussion on tasks.

Rules:

- Any member with `comment:create` may comment; GUEST is read-only.
- Authors may edit or soft-delete their own comments.
- OWNER and ADMIN may moderate any comment in their organization.
- Soft delete keeps the row, hides it from listings, and audits the change.

---

Label

Flexible tags.

Examples

- Bug
- Backend
- Frontend
- Urgent

Rules:

- A label belongs to one organization.
- Names are unique per organization, case-insensitively, among live labels.
- Delete is a soft delete; the name is released and may be reused.
- Tasks attach labels many-to-many via `label:assign`; attach and detach are
  idempotent.
- Label and attachment changes are recorded in the activity log.

---

Activity Log

Audit history.

Examples

- Task Created
- Member Invited
- Project Archived

---

# 9. Why creatorId and assigneeId?

Instead of

Task

userId

We use

creatorId

assigneeId

Reason

A generic userId has no meaning.

Questions like

Who created this?

Who is responsible?

cannot be answered.

Explicit relationships improve clarity.

---

# 10. Why Labels?

Without labels

Task

category

Only one category.

With labels

Task

Backend

Urgent

Bug

Authentication

A task may have multiple labels.

This is a Many-to-Many relationship.

---

# 11. Relationships

User

1 → Many Memberships

Organization

1 → Many Memberships

Organization

1 → Many Projects

Project

1 → Many Tasks

Task

1 → Many Comments

Task

Many → Many Labels

User

1 → Many Created Tasks

User

1 → Many Assigned Tasks

---

# 12. Enums

MembershipRole

OWNER

ADMIN

MANAGER

MEMBER

GUEST

---

TaskStatus

TODO

IN_PROGRESS

IN_REVIEW

DONE

CANCELLED

---

TaskPriority

LOW

MEDIUM

HIGH

URGENT

---

ProjectStatus

ACTIVE

ARCHIVED

COMPLETED

---

# 13. Business Rules

Only authenticated users may access protected routes.

Only organization members may access organization resources.

Only Owners and Admins may invite members.

Only Managers, Admins, and Owners may create projects.

Members may create tasks.

Guests cannot modify data.

Archived projects cannot receive new tasks.

Deleted tasks are soft deleted.

Comment authors own their comments; OWNER/ADMIN may moderate any comment.
Guests can read comments and labels but cannot create or modify them.
Label names are unique per organization (case-insensitively) and reusable after
soft delete. Attach and detach are idempotent.

---

# 14. Permission Matrix

| Action                   | Owner | Admin | Manager | Member |   Guest   |
| ------------------------ | :---: | :---: | :-----: | :----: | :-------: |
| Create Organization      |  ✅   |  ❌   |   ❌    |   ❌   |    ❌     |
| Invite Members           |  ✅   |  ✅   |   ❌    |   ❌   |    ❌     |
| Remove Members           |  ✅   |  ✅   |   ❌    |   ❌   |    ❌     |
| Create Project           |  ✅   |  ✅   |   ✅    |   ❌   |    ❌     |
| Archive Project          |  ✅   |  ✅   |   ❌    |   ❌   |    ❌     |
| Delete Project           |  ✅   |  ✅   |   ❌    |   ❌   |    ❌     |
| Create Task              |  ✅   |  ✅   |   ✅    |   ✅   |    ❌     |
| Assign Task              |  ✅   |  ✅   |   ✅    |   ❌   |    ❌     |
| Create Comment           |  ✅   |  ✅   |   ✅    |   ✅   |    ❌     |
| Edit/Delete Own Comment  |  ✅   |  ✅   |   ✅    |   ✅   |    ❌     |
| Moderate Any Comment     |  ✅   |  ✅   |   ❌    |   ❌   |    ❌     |
| Create/Update Label      |  ✅   |  ✅   |   ✅    |   ❌   |    ❌     |
| Delete Label             |  ✅   |  ✅   |   ❌    |   ❌   |    ❌     |
| Assign Label to Task     |  ✅   |  ✅   |   ✅    |   ✅   |    ❌     |
| Manage Webhooks          |  ✅   |  ✅   |   ❌    |   ❌   |    ❌     |

---

# 15. API Design Principles

Base URL

/api/v1

Every module is mounted under this prefix through one v1 router. Resource
prefixes are plural (`/organizations`, `/projects`, `/tasks`), and `GET /health`
remains a root liveness alias that is also exposed at `GET /api/v1/health`.

Health is the one deliberate exception to the response envelope. It returns a
raw `{ "status": "ok" }` so orchestrators can probe it without unwrapping
`data`. `GET /health/live`, `GET /health/ready`, and their `/api/v1/health`
equivalents are aliases for the same check.

### Project Lifecycle

- `POST /api/v1/projects/:projectId/archive` is the archive action. It sets the
  project's status to `ARCHIVED` and soft-deletes it (`deletedAt`), so it
  disappears from reads and listings but remains recoverable.
- `POST /api/v1/projects/:projectId/restore` clears `deletedAt` and returns the
  project to `ACTIVE`.
- `DELETE /api/v1/projects/:projectId` permanently removes the project (and its
  tasks/comments through cascading deletes). It is not an archive alias.

Use nouns instead of verbs.

Good

/projects

/tasks

Bad

/createProject

Always return JSON.

Always use HTTP status codes correctly.

### Pagination Envelope

Every list endpoint returns one shape:

```json
{
  "items": [],
  "pagination": {
    "page": 1,
    "limit": 10,
    "total": 0,
    "totalPages": 0,
    "hasNext": false,
    "hasPrev": false
  }
}
```

This applies to tasks, projects, and activity today, and to any future user
list. `items` always holds the resource array; pagination metadata lives only
under `pagination`.

---

# 16. Error Response

Example

{
"success": false,
"message": "Project not found",
"errors": []
}

---

# 17. Success Response

{
"success": true,
"data": {}
}

---

# 18. Database Design Principles

- UUID primary keys
- Foreign keys
- Composite indexes where appropriate
- Soft deletes
- Audit logging
- Normalized schema

---

# 19. Soft Delete Strategy

Task

deletedAt

Project

deletedAt

Reason

Allow recovery of accidentally deleted data. Project archiving is the
soft-delete action (`POST /projects/:id/archive`, recoverable through
`POST /projects/:id/restore`); `DELETE /projects/:id` is permanent removal.

---

# 20. Development Workflow

Every feature follows the same lifecycle.

1. Design
2. Review
3. Implement
4. Test
5. Document
6. Commit
7. Push
8. Code Review

No feature is complete until all eight steps are finished.

---

# 21. Folder Structure

src

config/

modules/

shared/

app.ts

server.ts

Every feature contains:

controller/

service/

repository/

routes/

dto/

schemas/

types/

---

# 22. Project Roadmap

The original feature-by-phase list is complete. Current status:

| Phase | Scope | Status |
| --- | --- | --- |
| Phase 1 | Multi-tenant isolation, RBAC, optimistic concurrency, append-only audit | Complete |
| API hardening | Refresh rotation, cookies, rate limits, request IDs, idempotency, OpenAPI | Complete |
| Phase 2 | Comments and labels | Complete |
| Phase 3 | Redis cache, BullMQ queues, worker process, invite emails, webhooks, async project metrics | Current |

Future work (not scheduled):

- A real email provider behind the existing `Mailer` interface.
- A transactional outbox for webhooks (the delivery log is the current audit
  trail).
- Encrypting webhook secrets at rest and exposing delivery history via the API.
- Multi-instance rate limiting backed by Redis, then cache/queue dashboards and
  alerting.

---

# 23. Engineering Principles

- Keep controllers thin.
- Keep business logic in services.
- Repositories only access the database.
- Prefer composition over duplication.
- Design before coding.
- Document architectural decisions.
- Add dependencies only when needed.
- Build features incrementally.
- Write code that your future self can understand.

---

# 24. Definition of Done

A feature is complete only when:

- Requirements documented
- Database updated (if needed)
- API implemented
- Validation added
- Tests written
- Documentation updated
- Code reviewed
- Merged into main

---

# 25. Implementation Decisions (Phase 1)

## Runtime Module System

The project compiles TypeScript to **CommonJS** using
`module: NodeNext` + `moduleResolution: NodeNext` (no `"type": "module"` in
`package.json`). This keeps extensionless relative imports valid and lets
`npm run build && npm start` run `dist/server.js` directly with Node.

Full ESM (requiring `.js` extensions on every relative import) is intentionally
deferred. Dynamic `import()` of local modules is avoided because Node does not
apply extension resolution to it; use static imports instead.

## Project Data Model

- `settings` is a JSON column defaulting to `{}` for per-project configuration
  that does not deserve its own relational table yet.
- `createdBy` is a nullable foreign key to `users` so legacy projects can exist
  before creator tracking; every new project is created with it set.
- `(organizationId, key)` is a unique constraint. Application code still
  resolves collisions by suffixing a counter, but the database is the final
  guard against race conditions.

## Error Handling

- There is a single Express error-handling middleware:
  `src/shared/middleware/errorHandler.ts`, mounted last in `src/app.ts`.
- Operational errors are represented by `AppError` subclasses in
  `src/shared/types/errors.ts` (`BadRequestError`, `ValidationError`,
  `AuthenticationError`, `AuthorizationError`, `NotFoundError`, `ConflictError`,
  `DatabaseError`). Do not add parallel factories; throw the appropriate class.
- Unknown/unexpected errors return 500 (message hidden in production). Zod and
  Prisma P2002/P2025 are normalized by the same handler.

## Authentication Contract

- **Identity is consolidated under `/api/v1/auth`.** Registration, login,
  refresh, logout, the caller's identity (`GET /api/v1/auth/me`), and password
  changes all live there.
- **One login endpoint:** `POST /api/v1/auth/login` establishes a session and
  returns an access/refresh token pair. `POST /api/v1/auth/refresh` rotates the
  pair: the presented refresh token is revoked and replaced with a new refresh
  token alongside a new access token.
- **Registration is not authentication.** `POST /api/v1/auth/register` creates the
  account and returns `201 { user }`; it never returns tokens. The client then
  calls `POST /api/v1/auth/login`.
  - Account creation and session establishment stay separate, so unverified or
    mistyped addresses never receive a session, and future gates (email
    verification, terms acceptance, admin approval, CAPTCHA, stricter rate
    limits) can run between the two steps.
  - Token minting, signing, logging, and rate limiting stay in one auditable
    module instead of being duplicated across user endpoints.
- **Legacy `POST /api/users/login` was removed** (breaking change). It returned
  a user but no tokens, which made it a trap for clients. Call
  `POST /api/v1/auth/login` instead.
- **Email verification:** `config.auth.requireEmailVerification` (env
  `REQUIRE_EMAIL_VERIFICATION`) is checked in `validateCredentials` after the
  password check. It defaults to `false` because this project does not yet send
  email; enabling it before a verification-link flow exists would lock new
  accounts out of the API.
- **Token storage guidance:** access tokens are short-lived and may be held in
  memory; refresh tokens are long-lived. Browser clients receive the refresh
  token only as an `HttpOnly; Secure; SameSite=Strict` cookie scoped to
  `/api/v1/auth`; mobile/API clients read it from the JSON response body.
- Login normalizes the email to lowercase/trimmed before lookup, so it matches
  the normalized address stored at registration.

## User Module Hardening (P0)

- User reads and mutations are self-service only. The caller is resolved from
  the access token; no route accepts a user id from the URL.
  `GET /api/v1/auth/me` is the canonical identity read; the `/api/v1/users`
  routes are self-service profile and verification endpoints.
  - `GET /api/v1/users/me` — caller's profile.
  - `PATCH /api/v1/users/me` — update `name`, `email`, or `avatar`.
  - `PATCH /api/v1/users/me/avatar` — update the avatar only.
  - `DELETE /api/v1/users/me` — delete the caller's account.
- The public `GET /api/v1/users/:id` reader and the authenticated global
  `GET /api/v1/users` list were removed. They exposed profiles by id and allowed
  any signed-in user to enumerate every account. Organization member reads stay
  at `GET /api/v1/organizations/:id/members`, which is membership-gated.
- `updateUserSchema` is `.strict()` and accepts only `name`, `email`, and
  `avatar`. Privilege-bearing fields are rejected with `400`:
  - `password` changes only through `POST /api/v1/auth/change-password`, which
    verifies the current password.
  - `isVerified` is written only by the server-side email-verification flow.

## Tenant Denial Semantics

- A foreign resource id and an unknown resource id are intentionally
  indistinguishable on item routes: both return `404`.
  `checkMembership` in `src/shared/middleware/tenant.ts` resolves the caller's
  membership and throws `NotFoundError` for a missing organization or a
  non-member. This prevents an attacker from confirming that another tenant's
  id exists.
- `403` is reserved for a caller who is a member of the organization but lacks
  the required permission (`requirePermission`).

## Production Hardening (P3)

### Refresh Token Rotation and Revocation

- `refresh_tokens` stores only a SHA-256 hash of each refresh token, plus
  `userId`, `familyId`, `expiresAt`, `revokedAt`, and `replacedBy`. Raw tokens
  are never persisted.
- Login starts a token family. Every `POST /api/v1/auth/refresh` rotates the
  refresh token inside the same family: the old row is revoked with
  `replacedBy` pointing at the new row, and the response contains a new access
  and refresh token.
- `POST /api/v1/auth/logout` revokes the presented refresh token (body or
  cookie) and clears the cookie.
- `POST /api/v1/auth/change-password` revokes every refresh token for the user,
  forcing a fresh login on all devices.
- Reuse detection: presenting a revoked token revokes every still-active token
  in its family and returns `401`. Concurrent rotations use a conditional
  revoke so only one request can win.

### Browser Cookie Storage

- The login and refresh responses set `tf_refresh_token` with
  `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth` and a max-age derived
  from `JWT_REFRESH_EXPIRY`.
- The token pair is still returned in the JSON body for mobile/API clients.
  `POST /api/v1/auth/refresh` accepts either source.

### Rate Limiting

- `express-rate-limit` guards the auth endpoints with strict per-IP buckets
  (login, register, refresh) and all other v1 writes with a moderate bucket.
- Limits are configurable through `RATE_LIMIT_*` env vars and return `429` with
  `{ "code": "RATE_LIMITED" }`. Test runs use relaxed defaults unless an env
  var is explicitly set.

### Request IDs

- `X-Request-Id` is echoed on every response. A syntactically safe inbound id
  is preserved; otherwise a UUID is generated. The id is attached to request
  logs and to error response bodies.

### Idempotency Keys

- `POST` create endpoints for organizations, projects, and tasks accept an
  optional `Idempotency-Key` header.
- Keys are scoped to the authenticated user and persist the status code and
  response body for `IDEMPOTENCY_TTL_MS` (default 24h). Replaying the same key
  and payload returns the original response with `Idempotent-Replayed: true`;
  reusing a key for a different request returns `409`.

### OpenAPI Contract

- The committed contract is `docs/openapi.json`, generated from
  `src/docs/openapi.ts` with `npm run openapi:generate`.
- It is served at `GET /api/v1/docs` (and `/api/v1/openapi.json`), with relative
  paths and `servers: [{ "url": "/api/v1" }]`.

### Soft Delete and Project Keys

- The unique project key is a partial index
  (`projects_organizationId_key_active_key ... WHERE "deletedAt" IS NULL`).
  Archiving a project therefore releases its key for a new active project.
- Restoring an archived project whose key was reused can conflict at the
  database level; the API surfaces that as `409`.

### Redis, Queues, and Workers (Phase 3)

- **Cache:** one shared `ioredis` connection (`lazyConnect`,
  `enableOfflineQueue: false`) backs the membership cache
  (`membership:<orgId>:<userId>`, 60s TTL, positive entries only, invalidated on
  every membership mutation) and the project metrics cache
  (`project:<id>:metrics`, 300s TTL). Every cache call is best-effort and falls
  back to Postgres; a Redis outage never fails a request or fails open.
- **Queues:** BullMQ queues `emails`, `webhooks`, and `project-metrics` use a
  dedicated connection per queue/worker. Producers enqueue after commit and
  log-and-continue on failure, so a queue outage cannot roll back a mutation.
- **Worker:** `npm run worker` starts a separate process that consumes all three
  queues with retries and exponential backoff. The API never starts workers.
- **Webhooks:** `webhook_endpoints` (per organization, `webhook:manage` for
  OWNER/ADMIN) receive `task.done` events when a task transitions to `DONE`.
  Each attempt writes a `webhook_deliveries` row and is signed with
  `HMAC_SHA256(secret, "<timestamp>.<body>")`. Secrets are returned only on
  create and rotate; listing never exposes them.
- **Metrics:** project progress counters are cached and recomputed
  asynchronously on task create/update/delete; `GET /projects/:id/metrics`
  returns the same shape whether the value came from Redis or Postgres.

Operational details (env vars, queues, signature verification, delivery
inspection, troubleshooting) live in [operations.md](operations.md).

### CI

- `.github/workflows/ci.yml` runs `npm ci`, Prisma generate/migrate, typecheck,
  lint, OpenAPI drift check, tests, and build against PostgreSQL
  (`taskflow_test`) and Redis services.

## Optimistic Concurrency (Task)

- `Task.version Int @default(1)` (migration `20261203120000_add_task_version`).
- `GET` responses include `version`; `PATCH`/`PUT` bodies must include `version`
  (`400` if missing or if no other field is provided).
- Updates go through `taskRepository.updateWithVersion`, a single conditional
  `updateMany({ where: { id, version, deletedAt: null }, data: { ...patch,
  version: { increment: 1 } } })`. If `count === 0` the handler distinguishes
  deleted/missing (`404`) from a stale write (`409` with the current version).
- No automatic retry: the client reloads on `409`. The conditional update is the
  authoritative guard; the pre-read in the service is only for permission and
  status-transition checks.
- The repository accepts `Prisma.TransactionClient | PrismaClient`, so Slice 4
  can compose it inside `prisma.$transaction`.

## Audit Log (ActivityLog)

- `activity_logs` table: append-only rows with `organizationId`, `actorId`,
  `entityType`, `entityId`, `action`, `metadata` (JSON), `createdAt`. No
  `updatedAt`/`deletedAt` — immutable.
- The repository (`src/modules/activity/activity.repository.ts`) exposes only
  `record` and read methods. There are no update/delete methods, and the API
  exposes only `GET /api/v1/organizations/:organizationId/activity`
  (membership required); write attempts on that path 404.
- Every meaningful task diff (status, assignee, priority, due date, delete)
  writes one log row inside the same `prisma.$transaction` as the mutation, so
  a failed mutation (including `409` from OCC) rolls back its logs — no orphan
  audit rows. Permission and transition checks run before the transaction.
- Actions: `task.status_changed`, `task.assigned`, `task.priority_changed`,
  `task.due_date_changed`, `task.deleted`, each with `{ from, to }` metadata.
- The audit repository accepts `Prisma.TransactionClient`, so it composes with
  any mutation that needs documenting.

See `docs/plans/completed/phase-1-plan.md` for the implementation contract.

## Testing

- `npm test` (Vitest) runs unit + integration suites. Integration tests never
  touch the development database:
  - `src/__tests__/setup.ts` (vitest `setupFiles`) loads `.env`, then rewrites
    `DATABASE_URL` to `taskflow_test` (or uses `TEST_DATABASE_URL`) before any
    app module is imported — required because `src/lib/prisma.ts` reads the
    variable at import time and `dotenv` never overrides existing values.
  - `helpers.ts#assertTestDatabase()` runs in every suite's `beforeAll` as a
    second guard: if the URL is not the test database, the suite throws instead
    of writing to dev data.
- One-time test database setup:
  ```bash
  psql "<dev DATABASE_URL without query>" -c 'CREATE DATABASE taskflow_test;'
  DATABASE_URL="<same url, db taskflow_test>" npx prisma migrate deploy
  ```
- Suites: `cross-tenant` (404 on every foreign route), `user-security`
  (self-service reads/mutations, no global user list, privilege-field
  rejection), `rbac` (role matrix per permission group), `occ`
  (400/409/stale-write/parallel writers), `audit` (one log per diff, rollback on
  forced failure, immutable log API), `auth-hardening` (rotation, replay,
  logout revocation, password revocation, cookie storage), `rate-limit` (429 +
  `RATE_LIMITED`), and `production-hardening` (OpenAPI, idempotency, request ids,
  partial project-key index).
- Verification before commit: `npx tsc --noEmit`, `npm run lint`,
  `npx vitest run`, `npm run build`.
- Tests create uniquely-addressed users/orgs per case instead of truncating,
  so suites stay independent.
- `tsconfig.build.json` excludes `src/**/__tests__/**`; `dist` contains only
  production code.
