# Phase 1 — Multi-Tenant Isolation, RBAC, OCC & Audit

> Durable plan file. Treat this as the source of truth across chat sessions.
> Read this file first in any new session instead of re-reading the whole repo.

## Goal

Make TaskFlow correct under real multi-tenant and concurrent use:

1. A user in Org A can never read or mutate Org B data.
2. Permissions are resolved in one middleware layer, not scattered in handlers.
3. Concurrent task edits are rejected with `409` using optimistic concurrency.
4. Every task state change atomically writes an immutable `ActivityLog` row.

## Current reality / dependencies

- `Task` model exists, but there is **no task module** yet (no controller/service/repository/dto/routes).
- `project` module references `settings` and `createdBy`; these were added to the schema and migration `20261203110500_add_project_settings_creator` (resolved).
- `requireRoles` / `requirePermission` in `src/shared/middleware/auth.ts` are **no-ops**.
- Routes currently mount inconsistently (`/api/users`, `/api/organization`, `api/...`).
- Build/typecheck/test are red (see review). Fix these before Phase 1 work.

**Dependency order:** Stabilize build → RBAC on org/project → build Task baseline → OCC → Audit log.

You cannot add OCC or audit to tasks that do not exist. Do not start at step 3.

## Slice 1 — RBAC + tenant isolation (org & project)

### Design

- Permission matrix lives in one file: `src/shared/auth/permissions.ts`.
- Roles: `OWNER | ADMIN | MANAGER | MEMBER | GUEST`.
- Permissions are strings, e.g. `org:read`, `org:update`, `org:delete`, `member:invite`,
  `member:remove`, `member:role:update`, `project:create`, `project:update`,
  `project:archive`, `task:create`, `task:assign`, `task:update`, `task:delete`, `comment:create`.

Matrix (from `docs/system-design.md`):

| Permission             | OWNER | ADMIN | MANAGER | MEMBER | GUEST |
| ---------------------- | :---: | :---: | :-----: | :----: | :---: |
| org:update             |  yes  |  yes  |   no    |   no   |  no   |
| org:delete             |  yes  |  no   |   no    |   no   |  no   |
| member:invite          |  yes  |  yes  |   no    |   no   |  no   |
| member:remove          |  yes  |  yes  |   no    |   no   |  no   |
| member:role:update     |  yes  |  yes  |   no    |   no   |  no   |
| project:create         |  yes  |  yes  |   yes   |   no   |  no   |
| project:update         |  yes  |  yes  |   yes   |   no   |  no   |
| project:archive        |  yes  |  yes  |   no    |   no   |  no   |
| task:create            |  yes  |  yes  |   yes   |  yes   |  no   |
| task:assign            |  yes  |  yes  |   yes   |   no   |  no   |
| task:update            |  yes  |  yes  |   yes   |  yes   |  no   |
| task:delete            |  yes  |  yes  |   yes   |   no   |  no   |
| comment:create         |  yes  |  yes  |   yes   |  yes   |  no   |

### Middleware

Create `src/shared/middleware/tenant.ts`:

- `requireOrgMembership(param = 'organizationId')`
  - reads `req.params[param]`, queries `membership` by `(userId, organizationId)`,
    rejects `400/404` if org missing or soft-deleted, `403` if no membership.
  - attaches `req.membership = { id, userId, organizationId, role }`.
- `requirePermission(permission)` — reads `req.membership.role`, checks matrix, `403` on deny.
- `resolveProjectTenant(param = 'id')` — loads project, derives `organizationId`,
  resolves membership, attaches it. Rejects soft-deleted project.
- `resolveTaskTenant(param = 'id')` — task → project → organization → membership.

Extend Express request typing once in `src/shared/types/express/index.d.ts`
(`user`, `membership`) and remove duplicate global declarations.

### Changes

- Replace no-op `requireRoles` / `requirePermission` in `auth.ts` (or delete them).
- Wire RBAC into `organization.routes.ts` and `project.routes.ts` per endpoint.
- Add defense-in-depth `assertOrgAccess` calls in services for nested resources.
- Remove ad-hoc `(req as any).user` and `console.log` from organization controller.
- Fix `GET /organization/:id` and `/:id/members` so non-members get `403`.

### Acceptance

- Org A user hitting Org B id on every org/project route gets `403` (not `404` leak of existence is acceptable only if consistent; prefer `403`).
- Member cannot create/update/archive project; Manager can create but not archive.
- Guest can read but cannot write.
- No route handler does role string comparison inline.

## Slice 2 — Task module baseline

Build `src/modules/task/` following the project module pattern:

- `task.dto.ts` (create/update/list/assign/status), `task.repository.ts`,
  `task.service.ts`, `task.controller.ts`, `task.routes.ts`, `task.types.ts`.
- Routes under `/api/v1/projects/:projectId/tasks` and `/api/v1/tasks/:id`.
- Enforce `task:*` permissions via tenant middleware.
- Soft delete only; list filters: status, priority, assigneeId, search, pagination.
- Project schema alignment is done: `settings`, `createdBy`, and
  `@@unique([organizationId, key])` are in the schema with a migration.

### Acceptance

- CRUD + assign + status transition with validation.
- Cross-tenant access blocked by middleware, not controller code.
- Pagination response shape matches the rest of the API (pick one envelope and reuse).

## Slice 3 — Optimistic concurrency (done)

Schema/migration `20261203120000_add_task_version` applied; DTO requires
`version`; `updateWithVersion` conditional update; verified with sequential and
parallel smoke tests (one 200 + one 409, no lost update).

### Schema

```prisma
model Task {
  // ...
  version Int @default(1)
}
```

Migration: add column with default 1 (backfills existing rows).

### Contract

- `GET` returns `version`.
- `PATCH/PUT` **requires** `version` in the body (reject `400` if missing).
- Repository update is conditional:

```ts
const result = await tx.task.updateMany({
  where: { id, version: expectedVersion, deletedAt: null },
  data: { ...patch, version: { increment: 1 } },
});

if (result.count === 0) {
  const current = await tx.task.findUnique({ where: { id } });
  if (!current || current.deletedAt) throw new NotFoundError('Task');
  throw new ConflictError(
    `Task was modified by someone else. Current version: ${current.version}`,
  );
}
```

- Return the updated row with the **new** version.
- Do not retry automatically; return `409` so the client can reload.

### Acceptance

- Two parallel updates with the same version: exactly one succeeds, the other gets `409`.
- Stale version never overwrites newer data.
- Missing version returns `400`.

## Slice 4 — ActivityLog in transactions (done)

Migration `20261203130000_add_activity_logs`; append-only repository; task
update/delete wrapped in `prisma.$transaction` with one log per meaningful
diff; read-only `GET /api/v1/organizations/:organizationId/activity`.
Verified: rollback on forced failure, exactly one log per change, no
mutation endpoints. Also fixed `validate` for Express 5's getter-only
`req.query` (was a 500 on every query-validated route).

### Schema

```prisma
model ActivityLog {
  id             String   @id @default(uuid())
  organizationId String
  actorId        String
  entityType     String   // "task" | "project" | "membership"
  entityId       String
  action         String   // "task.status_changed", "task.assigned", ...
  metadata       Json     @default("{}")
  createdAt      DateTime @default(now())

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  actor        User         @relation("ActivityActor", fields: [actorId], references: [id])

  @@index([organizationId, createdAt])
  @@index([entityType, entityId])
  @@map("activity_logs")
}
```

Add `activityLogs` relations to `User` and `Organization`. No `updatedAt`, no `deletedAt` — immutable.
Enforce immutability at app layer (no update/delete repository methods) and optionally
with a DB trigger in a later migration.

### Transaction pattern

```ts
return prisma.$transaction(async (tx) => {
  const updated = await taskRepository.updateWithVersion(tx, id, expectedVersion, patch);
  await activityRepository.record(tx, {
    organizationId,
    actorId,
    entityType: 'task',
    entityId: id,
    action: 'task.status_changed',
    metadata: { from: previous.status, to: patch.status },
  });
  return updated;
});
```

Rules:
- Audit repository accepts `Prisma.TransactionClient`, never the global client, so it composes.
- Record only meaningful diffs (status, assignee, priority, due date, delete/restore).
- If the update throws (including `409`), the transaction rolls back: no orphan log.
- Permission check happens before the transaction.

### Acceptance

- Forced failure inside the transaction leaves neither the task change nor a log.
- Successful status change writes exactly one log with before/after metadata.
- Logs cannot be modified or deleted through the API.

## Session strategy (avoid context limits)

Work in small slices; one slice per session. Persist decisions in this file, not in chat.

1. **New session per slice.** Start with: "Read `docs/plans/completed/phase-1-plan.md` and only the files listed for Slice N."
2. **`/compact` only inside a slice** when the transcript gets long; it is lossy, so never rely on it for exact contracts.
3. **Commit after every slice** so a new session can inspect `git log`/`git diff` instead of re-reading everything.
4. **Keep prompts scoped:** one deliverable, explicit files, explicit acceptance command.
5. **Use subagents for exploration** (searching the repo) so file dumps do not fill the main session.

Suggested split:

- Session A: fix build/typecheck/test + commit.
- Session B: Slice 1 (RBAC + tenant).
- Session C: Slice 2 (Task module baseline).
- Session D: Slice 3 (OCC).
- Session E: Slice 4 (ActivityLog + transactions).
- Session F: integration tests + docs.

## Session F — Integration tests (done)

- Test DB: `taskflow_test`, derived from `DATABASE_URL` by
  `src/__tests__/setup.ts` (vitest `setupFiles`), or explicit `TEST_DATABASE_URL`.
  `helpers.ts` also asserts the URL before any suite runs, so a misconfigured
  run refuses to touch the development database.
- One-time setup:
  `psql "<dev url>" -c 'CREATE DATABASE taskflow_test;'` then
  `DATABASE_URL="<url with taskflow_test>" npx prisma migrate deploy`.
- Suites in `src/__tests__/integration/`:
  - `cross-tenant.test.ts` — Org B user gets 404 on every Org A org/project/task/activity
    route (indistinguishable from unknown ids); lists show only the caller's data.
  - `rbac.test.ts` — full role matrix: admin/manager/member/guest/owner cases per
    permission group (org, project, task, members).
  - `occ.test.ts` — missing version 400, stale version 409 without overwrite,
    parallel writers exactly one 200 + one 409, no lost update.
  - `audit.test.ts` — one log per meaningful diff with `{from,to}`, no log for
    rejected writes, forced failure rolls back change + log, delete logged
    atomically, no mutation endpoints for logs.
- `tsconfig.build.json` excludes `src/**/__tests__/**` so tests never ship in `dist`.

## Definition of done for Phase 1

- [x] `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` all pass.
- [x] Integration tests prove cross-tenant denial, role matrix, `409` on stale write,
      and atomic audit logging.
- [x] No endpoint trusts a tenant id without resolving membership.
- [x] `docs/system-design.md` updated with the concurrency and audit decisions.
