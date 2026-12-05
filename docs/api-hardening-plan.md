# API Hardening Plan

> Durable plan. Prioritized P0 → P3, with the exact route/DTO/middleware changes.
> Source review: current `feature/project-module` surface, merged to `main` at
> `fc0a364`.

## Goals

1. Close the security holes in the user module.
2. Make one consistent, versioned API surface that a frontend can rely on.
3. Give clients stable, machine-readable errors.
4. Add the production plumbing an API needs: auth rotation/revocation, rate
   limits, request ids, idempotency, and an OpenAPI contract.
5. Keep the Phase 1 guarantees (tenant isolation, RBAC, OCC, audit) intact —
   every change below must keep `npx vitest run` green.

## Current surface (as-is)

```text
GET  /health                                          (raw body, no envelope)

POST /api/users/register
GET  /api/users/profile                    auth
POST /api/users/verify-email               auth
GET  /api/users/:id                        NO AUTH
PUT  /api/users/:id                        NO AUTH
DELETE /api/users/:id                      NO AUTH
PATCH /api/users/:id/avatar                auth
GET  /api/users                            auth (global list)

POST /api/auth/login
POST /api/auth/refresh
GET  /api/auth/me                          auth
POST /api/auth/logout                      auth
POST /api/auth/change-password             auth

POST /api/organization
GET  /api/organization
GET  /api/organization/:id
PUT  /api/organization/:id
DELETE /api/organization/:id
GET  /api/organization/:id/members
POST /api/organization/:id/members
PUT  /api/organization/:id/members/:userId/role
DELETE /api/organization/:id/members/:userId
GET  /api/organization/:id/role

POST /api/organizations/:organizationId/projects
GET  /api/organizations/:organizationId/projects
GET  /api/organizations/:organizationId/projects/stats
GET  /api/projects/:id
PUT  /api/projects/:id
DELETE /api/projects/:id          (archive)
POST /api/projects/:id/restore

POST /api/v1/projects/:projectId/tasks
GET  /api/v1/projects/:projectId/tasks
GET  /api/v1/tasks/:id
PUT  /api/v1/tasks/:id
PATCH /api/v1/tasks/:id
DELETE /api/v1/tasks/:id          (soft delete)

GET  /api/v1/organizations/:organizationId/activity
```

Known structural issues:

- Only tasks/activity are under `/api/v1`; everything else is unversioned.
- `/api/organization` is singular; elsewhere the resource is plural.
- `projectRoutes` is mounted at the broad `/api/`, so its middleware can
  intercept unrelated paths (this is what turned a removed `/api/users/login`
  into a `401` instead of `404`).
- Identity is split across `/api/users/profile` and `/api/auth/me`.
- Two pagination shapes: `{ users, pagination }` vs `{ projects, total, ... }`.

## Target surface (to-be)

Collections nest under their parent; item routes stay flat and resolve the
tenant from the resource. Everything lives under `/api/v1`.

```text
GET  /api/v1/health

POST /api/v1/auth/register
POST /api/v1/auth/login
POST /api/v1/auth/refresh
POST /api/v1/auth/logout
GET  /api/v1/auth/me
POST /api/v1/auth/change-password

GET    /api/v1/users/me
PATCH  /api/v1/users/me
PATCH  /api/v1/users/me/avatar
DELETE /api/v1/users/me
GET    /api/v1/organizations/:orgId/members     (replaces global user list)

POST   /api/v1/organizations
GET    /api/v1/organizations
GET    /api/v1/organizations/:orgId
PUT    /api/v1/organizations/:orgId
DELETE /api/v1/organizations/:orgId
GET    /api/v1/organizations/:orgId/members
POST   /api/v1/organizations/:orgId/members
PUT    /api/v1/organizations/:orgId/members/:userId/role
DELETE /api/v1/organizations/:orgId/members/:userId
GET    /api/v1/organizations/:orgId/role

POST   /api/v1/organizations/:orgId/projects
GET    /api/v1/organizations/:orgId/projects
GET    /api/v1/organizations/:orgId/projects/stats
GET    /api/v1/projects/:projectId
PATCH  /api/v1/projects/:projectId
DELETE /api/v1/projects/:projectId               (hard delete only)
POST   /api/v1/projects/:projectId/archive
POST   /api/v1/projects/:projectId/restore

POST   /api/v1/projects/:projectId/tasks
GET    /api/v1/projects/:projectId/tasks
GET    /api/v1/tasks/:taskId
PATCH  /api/v1/tasks/:taskId
DELETE /api/v1/tasks/:taskId                     (soft delete, documented)

GET    /api/v1/organizations/:orgId/activity
```

Decisions baked in: one version prefix, plural nouns, flat item routes with
tenant middleware, a single identity module, no public user reader, archive is
an explicit action instead of `DELETE`.

---

## P0 — Security & correctness

### [x] P0-1: Protect user reads; remove cross-tenant listing

- `GET /api/users/:id` (`src/modules/user/user.routes.ts`) has no
  `authenticate` and `getUserById` never checks `req.user`, so user profiles
  (name/email/avatar) are public by id.
- `GET /api/users` is authenticated but `listUsers`
  (`src/modules/user/user.service.ts`) applies no tenant filter, so any signed-in
  user can list every user in the system.

Changes:
- Delete the public `GET /:id` route; replace with `GET /users/me` (self only,
  `req.user.userId`).
- Delete the global `GET /users` list. Org member reads already exist at
  `GET /organizations/:orgId/members` and are membership-gated.
- Keep `PATCH /users/me/avatar` and `DELETE /users/me`, both self-only.

Files: `user.routes.ts`, `user.controller.ts`, `user.service.ts`,
`docs/system_design.md`.

Acceptance:
- `GET /api/v1/users/:anyId` without a token → `401` (and the route is gone).
- No endpoint returns users from another organization.
- `GET /api/v1/users/me` returns the caller only.

### [x] P0-2: Remove privilege-escalating fields from user updates

`updateUserSchema` currently accepts `isVerified` and `password`, and
`userService.updateUser` applies both. Once authentication is added, a user
could self-verify and change password without proving the current one.

Changes:
- Remove `isVerified` and `password` from `updateUserSchema`
  (`src/modules/user/user.dto.ts`).
- Password changes only via `POST /api/v1/auth/change-password` (already checks
  `currentPassword`).
- `isVerified` is written only by the server-side verification flow.
- Make the update schema `.strict()` so unknown keys are rejected, not silently
  dropped.

Acceptance: updating `isVerified`/`password` through the user endpoint → `400`.

### [x] P0-3: Authenticate the remaining user mutations

`PUT/DELETE /api/users/:id` lack `authenticate`; they currently return `401`
only because the controller happens to require `req.user`.

Changes: remove the `/:id` variants (see P0-1/P0-2 target) or, if kept, add
`authenticate` and a self check. Recommendation: remove them; self-service goes
through `/users/me`.

Acceptance: every user mutation without a token → `401`.

### [x] P0-4: Decide tenant denial semantics (403 vs 404)

`checkMembership` (`src/shared/middleware/tenant.ts`) returns `404` for a
missing org and `403` for an existing org the caller doesn't belong to, which
lets an attacker confirm that a foreign id exists.

Changes (recommended):
- Return `404` for both missing and foreign resources on item routes. Keep `403`
  only when the caller is a member but lacks the permission.
- Update `cross-tenant.test.ts` expectations from `403`→`404` for foreign ids.
- Document the choice in `docs/system_design.md`.

Acceptance: foreign and unknown ids are indistinguishable from the response.

### [x] P0-5: Repair lint

`.eslintrc.cjs` is legacy config; ESLint 9 needs a flat config, and
`@typescript-eslint` is not installed. `npm run lint` cannot run.

Changes:
- Add `typescript-eslint` (or `@typescript-eslint/parser` +
  `@typescript-eslint/eslint-plugin`).
- Replace `.eslintrc.cjs` with `eslint.config.mjs`.
- Add `lint` to the verification checklist and (P3) CI.

Acceptance: `npm run lint` exits 0 on the current tree.

---

## P1 — Consistency

### [x] P1-1: Version the whole surface

Move user/auth/organization/project routes under `/api/v1`. Keep
`/health` as a root liveness alias and also expose `/api/v1/health`.

Files: `src/app.ts`, every `*.routes.ts`, `src/__tests__/integration/helpers.ts`.

### [x] P1-2: Pluralize organizations

`/api/organization` → `/api/v1/organizations`. Update the mount, route tests,
and docs.

### [x] P1-3: Mount modules on distinct prefixes

Create one v1 router (e.g. `src/routes/v1.ts`) that mounts:

```ts
v1.use('/auth', authRoutes);
v1.use('/users', userRoutes);
v1.use('/organizations', organizationRoutes);
v1.use('/projects', projectRoutes);
v1.use('/tasks', taskRoutes);
v1.use('/activity', activityRoutes);
```

then `app.use('/api/v1', v1)`. This removes the broad `/api/` mount and the
blanket-auth interception class of bugs (the one already worked around in
`project.routes.ts`).

### [x] P1-4: Consolidate identity

- Canonical: `GET /api/v1/auth/me` and `POST /api/v1/auth/register` /
  `login` / `refresh` / `logout` / `change-password`.
- Remove `/api/v1/users/profile` and `/api/v1/users/register`; keep
  `/users/me` for profile mutation.
- Update `helpers.ts` and `auth-contract.test.ts` paths.

### [x] P1-5: One pagination envelope

Standardize on:

```json
{
  "items": [],
  "pagination": { "page": 1, "limit": 10, "total": 0, "totalPages": 0,
                  "hasNext": false, "hasPrev": false }
}
```

Apply to tasks, projects, activity, and (future) user lists. Update services,
controllers, DTO types, and tests.

### [x] P1-6: Health response

Either wrap `/health` in the standard envelope or explicitly document the
exception. Add `/health/live` and `/health/ready` aliases.

---

## P2 — HTTP semantics

### [x] P2-1: PUT vs PATCH

`PUT` and `PATCH` on tasks are identical partial updates. Remove `PUT` from
`task.routes.ts` and keep `PATCH` (partial + required `version`). If a full
replace is ever needed, define it explicitly.

### [x] P2-2: Archive is not DELETE

`DELETE /projects/:id` soft-archives. Add `POST /projects/:id/archive` (or
`PATCH { "status": "ARCHIVED" }`) and reserve `DELETE` for permanent removal.
Keep `POST /projects/:id/restore`.

### [x] P2-3: Machine-readable errors + codes

- Add a `code` field to `sendError` and an `ApiErrorCode` union
  (`VALIDATION_ERROR`, `STALE_VERSION`, `TENANT_FORBIDDEN`, `NOT_FOUND`,
  `CONFLICT`, `RATE_LIMITED`, `INTERNAL`).
- Give `AppError` subclasses a default `code`.
- For OCC, stop relying on `"Current version: N"` prose; return:

```json
{ "success": false, "code": "STALE_VERSION", "message": "…",
  "details": { "currentVersion": 3 } }
```

Update `occ.test.ts` and audit tests to assert the structured fields.

### [x] P2-4: Correct 204 responses

`sendSuccess(res, null, msg, 204)` calls `.json(...)`. Use
`res.status(204).send()` for deletes. Add a `sendNoContent` helper.

### [x] P2-5: 201 Location header

For creates, set `Location` to the item URL.

### [x] P2-6: Sorting

Add a whitelisted `sort` (and `order`) query param to list endpoints
(`createdAt`, `updatedAt`, `priority`, `dueDate`, `title`).

---

## P3 — Production hardening

### [x] P3-1: Refresh rotation + revocation

- Add a `refresh_tokens` table (hashed token, `userId`, `expiresAt`,
  `revokedAt`, optional `replacedBy`) or a `User.tokenVersion` counter.
- Rotate the refresh token on every `POST /refresh`; revoke the old one.
- `POST /logout` revokes the presented refresh token.
- `POST /change-password` revokes all of the user's refresh tokens.
- Add reuse detection: a revoked token presented again revokes the family.

### [x] P3-2: Refresh token storage for browsers

- Web: `HttpOnly; Secure; SameSite=Strict` cookie.
- Mobile/API: body, documented.
- Keep the access token short-lived (`15m`) and out of `localStorage` where
  possible.

### [x] P3-3: Rate limiting

`express-rate-limit` is already installed. Apply:
- strict limits on `/auth/login`, `/auth/register`, `/auth/refresh`;
- moderate limits on writes;
- return `429` with `code: "RATE_LIMITED"`.

### [x] P3-4: OpenAPI contract

- Generate an OpenAPI 3.1 document from the Zod schemas (e.g.
  `@asteasolutions/zod-to-openapi`) or hand-write it.
- Serve at `/api/v1/docs`; commit the spec so the frontend has a stable
  contract. This is the highest-leverage fix for the "which login do I call?"
  class of bugs.

### [x] P3-5: Idempotency keys

Accept `Idempotency-Key` on `POST` create endpoints; store the key + response
for a short TTL to prevent duplicate orgs/projects/tasks on retry.

### [x] P3-6: Request ids

Generate a `requestId` per request, echo it in `X-Request-Id`, and include it in
logs and error responses.

### [x] P3-7: Soft delete vs unique keys

`Project` has a unique `(organizationId, key)`. An archived project keeps its
key, so re-creating the same key conflicts. Add a partial unique index
`WHERE deleted_at IS NULL` (Prisma: raw migration SQL) or document the suffix
behavior.

### [x] P3-8: CI

Add a GitHub Actions workflow running:

```bash
npm ci
npx tsc --noEmit
npm run lint
npx vitest run
npm run build
```

with a Postgres service container and a migrated `taskflow_test`.

---

## Migration & compatibility

- These are breaking URL changes. The project is pre-public API, so do a clean
  break in one release rather than maintaining aliases.
- If a deprecation window is required, keep the old paths returning
  `410 Gone` with `{ "code": "ENDPOINT_MOVED", "location": "/api/v1/..." }` for
  one release.
- Update `docs/system_design.md`, `docs/database_design.md` (refresh tokens,
  partial index), and all integration helpers/tests in the same change.

## Test plan (must stay green)

- Existing 36 tests keep passing after path updates.
- New P0 tests: unauthenticated user read → `401`; no cross-tenant user list;
  `isVerified`/`password` rejected on user update.
- P0-4 tests: foreign ids return `404`.
- P2 tests: structured `409` (`code: STALE_VERSION`, `currentVersion`);
  `PUT /tasks` → `404/405`; archive endpoint transitions status; `204` has an
  empty body.
- P3 tests: refresh rotation invalidates the old token; logout revokes;
  rate limit returns `429`; idempotency replays the same response.

## Suggested sequencing

| Phase | Scope | Effort |
|---|---|---|
| P0 | security, DTO, lint | ~1 day |
| P1 | versioning, mounts, pagination, identity | ~1 day |
| P2 | semantics, errors, 204/201, sorting | ~1 day |
| P3 | rotation, cookies, rate limits, OpenAPI, CI | ~2–3 days |

P0 first, then P1 in the same pass (both touch routing), then P2, then P3.
