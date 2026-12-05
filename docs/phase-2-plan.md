# Phase 2 — Comments, Labels & Task Collaboration

> Durable plan. Read this first in a new session. Implement **one slice per
> session** using `docs/implementation-playbook.md`.
>
> Phase 1 (multi-tenant isolation, RBAC, OCC, atomic audit) is complete on
> `main` at `62d8d4b`. Phase 2 finishes the remaining core product features:
> **Comments** and **Labels**.

## Goal

1. Let members discuss tasks through comments, with membership-scoped access
   and author controls.
2. Let organizations tag tasks with reusable, color-coded labels
   (many-to-many), and filter tasks by label.
3. Keep every Phase 1 guarantee intact: tenant isolation, RBAC, OCC, atomic
   audit, response envelope, and pagination.

## Why this is Phase 2

`docs/product_requirements.md` core features: Authentication, Organizations,
Members, Roles & Permissions, Projects, Tasks, **Comments**, **Labels**,
Activity Logs. Everything except Comments and Labels is implemented. The rest
(notifications, file uploads, calendar, AI, analytics) are "Future Features".

## Out of scope: Redis & BullMQ

Redis caching and BullMQ workers are **Phase 3** (`docs/phase-3-plan.md`).
Do not add them here.

## Current reality / dependencies

- The `Comment` model + `comments` table already exist (migration
  `20260807145232_add_organization_models`). There is **no** comment module,
  routes, permissions, or tests.
- There is **no** `Label` or `TaskLabel` model or migration.
- `PERMISSIONS.COMMENT_CREATE` exists; comment update/delete and all label
  permissions do not.
- Reuse: `resolveTaskTenant`, `requireOrgMembership`, `requirePermission`,
  `authenticate`, `validate`, `idempotency()`, `buildPaginatedResponse`,
  `activityRepository.record(tx, ...)`, `sendSuccess/sendCreated/sendNoContent`.
- `toTaskResponse` strips relations; it must gain `labels` and `commentCount`.
- `docs/openapi.ts` is hand-maintained; regenerate `docs/openapi.json` with
  `npm run openapi:generate`.

## Prerequisites

1. Merge PR #1 (`feature/api-hardening`) into `main`.
2. Branch from updated `main`:
   ```bash
   git checkout main && git pull origin main
   git checkout -b feature/comments-labels
   ```
3. Test database ready (`taskflow_test`); see `src/__tests__/setup.ts`.

## Slice map

| Slice | Deliverable | Read ≤5 files | Acceptance |
| ----- | ----------- | ------------- | ---------- |
| P2-1 | Comment permissions + tenant resolver | permissions, tenant, task repo, schema | typecheck, lint |
| P2-2 | Comment DTO/types/repository | task dto/type, comment repo, schema | typecheck, lint |
| P2-3 | Comment service | task service, comment repo/dto/types, activity repo | typecheck, lint |
| P2-4 | Comment controller/routes/mount | task controller/routes, comment service, tenant, v1 | typecheck, lint |
| P2-5 | Comment integration tests | helpers, audit test, cross-tenant, rbac, comment routes | vitest comments |
| P2-6 | Label schema/migration/permissions/resolver | schema, permissions, tenant, org repo, migration example | prisma generate, typecheck, lint |
| P2-7 | Label DTO/types/repository/service | task dto/type/service, label repo, org repo | typecheck, lint |
| P2-8 | Label controller/routes/mount | task controller/routes, label service, tenant, v1 | typecheck, lint |
| P2-9 | Task integration (labels, commentCount, filter, attach/detach) | task repo/service/type/dto/routes | typecheck, lint |
| P2-10 | Label + task integration tests | helpers, comments test, cross-tenant, rbac, routes | vitest labels |
| P2-11 | Docs + OpenAPI + DoD | openapi.ts, system_design.md, this plan | openapi:generate, build |

---

## Slice P2-1 — Comment permissions + tenant resolver

### Goal
Add comment write permissions and a resolver that maps a comment → task →
project → organization → membership.

### Read only
- `src/shared/auth/permissions.ts`
- `src/shared/middleware/tenant.ts`
- `src/modules/task/task.repository.ts` (pattern)
- `prisma/schema.prisma` (only the `Comment` model)

### Create/modify
- `src/shared/auth/permissions.ts`
- `src/shared/middleware/tenant.ts`
- `src/modules/comment/comment.repository.ts` (new)

### Contract
- Add to `PERMISSIONS`:
  ```ts
  COMMENT_UPDATE: 'comment:update',
  COMMENT_DELETE: 'comment:delete',
  ```
- Add both to `OWNER`, `ADMIN`, `MANAGER`, `MEMBER`; `GUEST` stays empty.
- New `comment.repository.ts`:
  ```ts
  import { prisma } from '../../lib/prisma';

  export const findByIdWithTask = async (id: string) =>
    prisma.comment.findFirst({
      where: { id, deletedAt: null },
      include: {
        task: {
          select: {
            id: true,
            projectId: true,
            deletedAt: true,
            project: {
              select: { id: true, organizationId: true, deletedAt: true },
            },
          },
        },
      },
    });

  export const findById = async (id: string) =>
    prisma.comment.findFirst({ where: { id, deletedAt: null } });
  ```
- In `tenant.ts`, import `commentRepository` and add:
  ```ts
  export const resolveCommentTenant = async (req, _res, next) => {
    try {
      const userId = requireUserId(req);
      const comment = await commentRepository.findByIdWithTask(getParam(req.params.id));
      if (!comment || !comment.task || !comment.task.project ||
          comment.task.deletedAt || comment.task.project.deletedAt) {
        throw new NotFoundError('Comment');
      }
      await checkMembership(req, userId, comment.task.project.organizationId, 'Comment');
      next();
    } catch (error) {
      next(error);
    }
  };
  ```
  `checkMembership` and `getParam` are already module-level helpers.

### Acceptance
```bash
npm run typecheck
npm run lint
```

### Commit
`feat(comments): add comment permissions and tenant resolver`

### Prompt
```text
Read docs/phase-2-plan.md and follow ONLY "Slice P2-1".

Read only:
- src/shared/auth/permissions.ts
- src/shared/middleware/tenant.ts
- src/modules/task/task.repository.ts
- prisma/schema.prisma (Comment model only)

Create/modify only:
- src/shared/auth/permissions.ts
- src/shared/middleware/tenant.ts
- src/modules/comment/comment.repository.ts

Do not touch routes, services, or other modules.
Acceptance: npm run typecheck && npm run lint
Commit: feat(comments): add comment permissions and tenant resolver
```

---

## Slice P2-2 — Comment DTO, types, repository

### Goal
Define the comment request/response shapes and the data-access methods.

### Read only
- `src/modules/task/task.dto.ts`
- `src/modules/task/task.type.ts`
- `src/modules/comment/comment.repository.ts`
- `prisma/schema.prisma` (only the `Comment` model)

### Create/modify
- `src/modules/comment/comment.dto.ts` (new)
- `src/modules/comment/comment.types.ts` (new)
- `src/modules/comment/comment.repository.ts`

### Contract
- `comment.dto.ts`:
  ```ts
  import { z } from 'zod';

  const content = z.string().trim().min(1).max(5000);

  export const createCommentSchema = z.object({ content });
  export const updateCommentSchema = z.object({ content });

  export const commentListSchema = z.object({
    page: z.coerce.number().int().positive().default(1).optional(),
    limit: z.coerce.number().int().positive().max(100).default(20).optional(),
    sort: z.enum(['createdAt']).optional(),
    order: z.enum(['asc', 'desc']).optional(),
  });

  export type CreateCommentDto = z.infer<typeof createCommentSchema>;
  export type UpdateCommentDto = z.infer<typeof updateCommentSchema>;
  export type CommentListDto = z.infer<typeof commentListSchema>;
  ```
- `comment.types.ts`:
  ```ts
  export interface CommentResponse {
    id: string;
    taskId: string;
    authorId: string;
    content: string;
    createdAt: Date;
    updatedAt: Date;
    author?: { id: string; name: string; email: string } | null;
  }

  export interface CommentListParams {
    page?: number;
    limit?: number;
    sort?: string;
    order?: 'asc' | 'desc';
  }
  ```
- Add repository methods (all accept `Prisma.TransactionClient | typeof prisma`
  where a transaction is possible):
  ```ts
  create(db, data: { taskId; authorId; content })
  findByTask(taskId, { skip, take, sort, order }) // exclude deleted, include author select
  update(db, id, content)                         // updateMany where { id, deletedAt: null }
  softDelete(db, id)                              // updateMany where { id, deletedAt: null }
  ```
  `findByTask` returns `{ comments, total }` with `deletedAt: null`.

### Acceptance
```bash
npm run typecheck
npm run lint
```

### Commit
`feat(comments): add comment DTOs, types, and repository`

### Prompt
```text
Read docs/phase-2-plan.md and follow ONLY "Slice P2-2".

Read only:
- src/modules/task/task.dto.ts
- src/modules/task/task.type.ts
- src/modules/comment/comment.repository.ts
- prisma/schema.prisma (Comment model only)

Create/modify only:
- src/modules/comment/comment.dto.ts
- src/modules/comment/comment.types.ts
- src/modules/comment/comment.repository.ts

Do not touch services, controllers, or routes.
Acceptance: npm run typecheck && npm run lint
Commit: feat(comments): add comment DTOs, types, and repository
```

---

## Slice P2-3 — Comment service

### Goal
Implement comment business logic: create, list, update, soft delete, audit,
author/moderator rules.

### Read only
- `src/modules/task/task.service.ts` (pattern)
- `src/modules/comment/comment.repository.ts`
- `src/modules/comment/comment.dto.ts`
- `src/modules/comment/comment.types.ts`
- `src/modules/activity/activity.repository.ts`

### Create/modify
- `src/modules/comment/comment.service.ts` (new)

### Contract
- `createComment(taskId, actorId, data)`:
  - Load task via `taskRepository.findByIdWithProject(taskId)`; 404 if missing
    or deleted.
  - `prisma.$transaction`: create comment, then
    `activityRepository.record(tx, { organizationId, actorId, entityType:
    'comment', entityId: comment.id, action: 'comment.created', metadata:
    { taskId } })`.
  - Return the comment response.
- `listComments(taskId, params)`: paginate non-deleted comments, include author
  `{ id, name, email }`, return `buildPaginatedResponse`.
- `updateComment(commentId, actor, data)`:
  - Load `findByIdWithTask`; 404 if missing.
  - Author (`comment.authorId === actor.userId`) **or** `OWNER`/`ADMIN` may
    edit; otherwise `AuthorizationError`.
  - Transaction: update content + audit `comment.updated`
    (`metadata: { taskId }`).
- `deleteComment(commentId, actor)`:
  - Same author/moderator rule.
  - Transaction: soft delete + audit `comment.deleted`
    (`metadata: { taskId }`).
- Return type: `CommentResponse`.

### Acceptance
```bash
npm run typecheck
npm run lint
```

### Commit
`feat(comments): add comment service with audit and moderation`

### Prompt
```text
Read docs/phase-2-plan.md and follow ONLY "Slice P2-3".

Read only:
- src/modules/task/task.service.ts
- src/modules/comment/comment.repository.ts
- src/modules/comment/comment.dto.ts
- src/modules/comment/comment.types.ts
- src/modules/activity/activity.repository.ts

Create only:
- src/modules/comment/comment.service.ts

Do not touch controllers, routes, or other modules.
Acceptance: npm run typecheck && npm run lint
Commit: feat(comments): add comment service with audit and moderation
```

---

## Slice P2-4 — Comment controller, routes, mount

### Goal
Expose comment endpoints under `/api/v1`.

### Read only
- `src/modules/task/task.controller.ts`
- `src/modules/task/task.routes.ts`
- `src/modules/comment/comment.service.ts`
- `src/shared/middleware/tenant.ts`
- `src/routes/v1.ts`

### Create/modify
- `src/modules/comment/comment.controller.ts` (new)
- `src/modules/comment/comment.routes.ts` (new)
- `src/routes/v1.ts`

### Contract
- Controller uses `asyncHandler`, `sendSuccess`, `sendCreated`, `sendNoContent`
  exactly like the task controller.
- Routes:
  | Method | Path | Guards |
  | ------ | ---- | ------ |
  | GET | `/tasks/:id/comments` | `resolveTaskTenant`, `validate(commentListSchema,'query')` |
  | POST | `/tasks/:id/comments` | `resolveTaskTenant`, `requirePermission(COMMENT_CREATE)`, `idempotency()`, `validate(createCommentSchema)` |
  | PATCH | `/comments/:id` | `resolveCommentTenant`, `requirePermission(COMMENT_UPDATE)`, `validate(updateCommentSchema)` |
  | DELETE | `/comments/:id` | `resolveCommentTenant`, `requirePermission(COMMENT_DELETE)` |
- Export `taskCommentRoutes` (mounted under `/tasks`) and `commentRoutes`
  (mounted under `/comments`).
- In `src/routes/v1.ts`:
  ```ts
  v1.use('/tasks', taskCommentRoutes);
  v1.use('/comments', commentRoutes);
  ```
- `sendCreated` Location: `/api/v1/comments/${comment.id}`.

### Acceptance
```bash
npm run typecheck
npm run lint
```

### Commit
`feat(comments): expose comment routes`

### Prompt
```text
Read docs/phase-2-plan.md and follow ONLY "Slice P2-4".

Read only:
- src/modules/task/task.controller.ts
- src/modules/task/task.routes.ts
- src/modules/comment/comment.service.ts
- src/shared/middleware/tenant.ts
- src/routes/v1.ts

Create/modify only:
- src/modules/comment/comment.controller.ts
- src/modules/comment/comment.routes.ts
- src/routes/v1.ts

Do not touch services or other modules.
Acceptance: npm run typecheck && npm run lint
Commit: feat(comments): expose comment routes
```

---

## Slice P2-5 — Comment integration tests

### Goal
Prove comment CRUD, pagination, author/moderator rules, soft delete, audit, and
cross-tenant denial.

### Read only
- `src/__tests__/integration/helpers.ts`
- `src/__tests__/integration/audit.test.ts` (pattern)
- `src/__tests__/integration/cross-tenant.test.ts`
- `src/__tests__/integration/rbac.test.ts`
- `src/modules/comment/comment.routes.ts`

### Create/modify
- `src/__tests__/integration/comments.test.ts` (new)
- `src/__tests__/integration/cross-tenant.test.ts`
- `src/__tests__/integration/rbac.test.ts`

### Contract
Use `helpers.ts` (`registerAndLogin`, `createOrganization`, `createProject`,
`createTask`, `createMember`, `getActivity`, `assertTestDatabase`).

`comments.test.ts` must cover:
- create + list + pagination envelope;
- guest can read, gets `403` on create/update/delete;
- member can create; author can edit/delete own;
- another member gets `403` on edit/delete;
- owner/admin can moderate;
- soft-deleted comment disappears and cannot be patched;
- cross-tenant and unknown ids both `404`;
- one audit row per successful change (`entityType: 'comment'`), none on rejects.

Extend `cross-tenant.test.ts` and `rbac.test.ts` with the new routes.

### Acceptance
```bash
npx vitest run src/__tests__/integration/comments.test.ts
```
(Requires `taskflow_test`; see `src/__tests__/setup.ts`.)

### Commit
`test(comments): cover CRUD, moderation, audit, and tenant isolation`

### Prompt
```text
Read docs/phase-2-plan.md and follow ONLY "Slice P2-5".

Read only:
- src/__tests__/integration/helpers.ts
- src/__tests__/integration/audit.test.ts
- src/__tests__/integration/cross-tenant.test.ts
- src/__tests__/integration/rbac.test.ts
- src/modules/comment/comment.routes.ts

Create/modify only:
- src/__tests__/integration/comments.test.ts
- src/__tests__/integration/cross-tenant.test.ts
- src/__tests__/integration/rbac.test.ts

Acceptance: npx vitest run src/__tests__/integration/comments.test.ts
Commit: test(comments): cover CRUD, moderation, audit, and tenant isolation
```

---

## Slice P2-6 — Label schema, migration, permissions, resolver

### Goal
Add the `Label` and `TaskLabel` models, their migration, label permissions, and
`resolveLabelTenant`.

### Read only
- `prisma/schema.prisma` (Organization, Task, Comment)
- `src/shared/auth/permissions.ts`
- `src/shared/middleware/tenant.ts`
- `src/modules/organization/organization.repository.ts` (`getUserRole`)
- `prisma/migrations/20261205120000_p3_production_hardening/migration.sql`
  (raw-SQL/partial-index example)

### Create/modify
- `prisma/schema.prisma`
- `prisma/migrations/<timestamp>_add_labels_and_task_labels/migration.sql` (new)
- `src/shared/auth/permissions.ts`
- `src/shared/middleware/tenant.ts`
- `src/modules/label/label.repository.ts` (new)

### Contract
- Models:
  ```prisma
  model Label {
    id             String   @id @default(uuid())
    organizationId String
    name           String
    color          String   @default("#64748b")
    createdAt      DateTime @default(now())
    updatedAt      DateTime @updatedAt
    deletedAt      DateTime?

    organization   Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
    tasks          TaskLabel[]

    @@index([organizationId])
    @@map("labels")
  }

  model TaskLabel {
    taskId    String
    labelId   String
    createdAt DateTime @default(now())

    task      Task  @relation(fields: [taskId], references: [id], onDelete: Cascade)
    label     Label @relation(fields: [labelId], references: [id], onDelete: Cascade)

    @@id([taskId, labelId])
    @@index([labelId])
    @@map("task_labels")
  }
  ```
- Add `labels TaskLabel[]` to `Task` and `labels Label[]` to `Organization`.
- Create the migration with `npx prisma migrate dev --create-only --name
  add_labels_and_task_labels`, then add:
  ```sql
  CREATE UNIQUE INDEX labels_org_name_unique
    ON labels (organization_id, lower(name))
    WHERE deleted_at IS NULL;
  ```
  Then run `npx prisma migrate dev`.
- Permissions:
  ```ts
  LABEL_CREATE: 'label:create',
  LABEL_UPDATE: 'label:update',
  LABEL_DELETE: 'label:delete',
  LABEL_ASSIGN: 'label:assign',
  ```
  Role map: create/update/assign → `OWNER`, `ADMIN`, `MANAGER`;
  assign also `MEMBER`; delete → `OWNER`, `ADMIN`; `GUEST` none.
- `label.repository.ts`: `findByIdWithOrg(id)` (label + organization
  `{ id, deletedAt }`, only `deletedAt: null`).
- `tenant.ts`: add `resolveLabelTenant` (label → org → `checkMembership`,
  404 on missing/deleted/non-member).

### Acceptance
```bash
npx prisma generate
npm run typecheck
npm run lint
```

### Commit
`feat(labels): add label schema, migration, and permissions`

### Prompt
```text
Read docs/phase-2-plan.md and follow ONLY "Slice P2-6".

Read only:
- prisma/schema.prisma
- src/shared/auth/permissions.ts
- src/shared/middleware/tenant.ts
- src/modules/organization/organization.repository.ts
- prisma/migrations/20261205120000_p3_production_hardening/migration.sql

Create/modify only:
- prisma/schema.prisma
- prisma/migrations/<timestamp>_add_labels_and_task_labels/migration.sql
- src/shared/auth/permissions.ts
- src/shared/middleware/tenant.ts
- src/modules/label/label.repository.ts

Acceptance: npx prisma generate && npm run typecheck && npm run lint
Commit: feat(labels): add label schema, migration, and permissions
```

---

## Slice P2-7 — Label DTO, types, repository, service

### Goal
Implement label CRUD logic with per-organization unique names and audit.

### Read only
- `src/modules/task/task.dto.ts`
- `src/modules/task/task.type.ts`
- `src/modules/task/task.service.ts`
- `src/modules/label/label.repository.ts`
- `src/modules/organization/organization.repository.ts`

### Create/modify
- `src/modules/label/label.dto.ts` (new)
- `src/modules/label/label.types.ts` (new)
- `src/modules/label/label.service.ts` (new)
- `src/modules/label/label.repository.ts`

### Contract
- DTO:
  - `createLabelSchema`: `name` 1–50 trimmed; `color` optional
    `/^#[0-9a-fA-F]{6}$/`.
  - `updateLabelSchema`: same fields optional, at least one.
  - `labelListSchema`: `page`, `limit` (max 100), `search`, `sort`, `order`.
- Repository: `create`, `findByOrganization`, `findByName(organizationId, name,
  excludeId?)` (case-insensitive, `deletedAt: null`), `update`, `softDelete`.
- Service:
  - `createLabel(organizationId, actorId, data)`: duplicate name → `409`;
    transaction + audit `label.created` (`entityType: 'label'`).
  - `listLabels(organizationId, params)`: pagination.
  - `updateLabel(labelId, organizationId, actorId, data)`: duplicate check
    excluding self; transaction + audit `label.updated`.
  - `deleteLabel(labelId, organizationId, actorId)`: soft delete; transaction +
    audit `label.deleted`.
  - Map P2002 to `ConflictError`.

### Acceptance
```bash
npm run typecheck
npm run lint
```

### Commit
`feat(labels): add label service with per-org uniqueness and audit`

### Prompt
```text
Read docs/phase-2-plan.md and follow ONLY "Slice P2-7".

Read only:
- src/modules/task/task.dto.ts
- src/modules/task/task.type.ts
- src/modules/task/task.service.ts
- src/modules/label/label.repository.ts
- src/modules/organization/organization.repository.ts

Create/modify only:
- src/modules/label/label.dto.ts
- src/modules/label/label.types.ts
- src/modules/label/label.service.ts
- src/modules/label/label.repository.ts

Acceptance: npm run typecheck && npm run lint
Commit: feat(labels): add label service with per-org uniqueness and audit
```

---

## Slice P2-8 — Label controller, routes, mount

### Goal
Expose label endpoints under `/api/v1`.

### Read only
- `src/modules/task/task.controller.ts`
- `src/modules/task/task.routes.ts`
- `src/modules/label/label.service.ts`
- `src/shared/middleware/tenant.ts`
- `src/routes/v1.ts`

### Create/modify
- `src/modules/label/label.controller.ts` (new)
- `src/modules/label/label.routes.ts` (new)
- `src/routes/v1.ts`

### Contract
- Routes:
  | Method | Path | Guards |
  | ------ | ---- | ------ |
  | GET | `/organizations/:organizationId/labels` | `requireOrgMembership('organizationId')`, list validation |
  | POST | `/organizations/:organizationId/labels` | same + `requirePermission(LABEL_CREATE)` + `idempotency()` + `validate(createLabelSchema)` |
  | PATCH | `/labels/:id` | `resolveLabelTenant`, `requirePermission(LABEL_UPDATE)` |
  | DELETE | `/labels/:id` | `resolveLabelTenant`, `requirePermission(LABEL_DELETE)` |
- Export `organizationLabelRoutes` and `labelRoutes`.
- Mount:
  ```ts
  v1.use('/organizations', organizationLabelRoutes);
  v1.use('/labels', labelRoutes);
  ```

### Acceptance
```bash
npm run typecheck
npm run lint
```

### Commit
`feat(labels): expose label routes`

### Prompt
```text
Read docs/phase-2-plan.md and follow ONLY "Slice P2-8".

Read only:
- src/modules/task/task.controller.ts
- src/modules/task/task.routes.ts
- src/modules/label/label.service.ts
- src/shared/middleware/tenant.ts
- src/routes/v1.ts

Create/modify only:
- src/modules/label/label.controller.ts
- src/modules/label/label.routes.ts
- src/routes/v1.ts

Acceptance: npm run typecheck && npm run lint
Commit: feat(labels): expose label routes
```

---

## Slice P2-9 — Task integration

### Goal
Return labels and comment counts on tasks, filter tasks by label, and
attach/detach labels.

### Read only
- `src/modules/task/task.repository.ts`
- `src/modules/task/task.service.ts`
- `src/modules/task/task.type.ts`
- `src/modules/task/task.dto.ts`
- `src/modules/task/task.routes.ts`

### Create/modify
- `src/modules/task/task.repository.ts`
- `src/modules/task/task.service.ts`
- `src/modules/task/task.type.ts`
- `src/modules/task/task.dto.ts`
- `src/modules/task/task.routes.ts`
- `src/modules/task/task.controller.ts`
- `src/modules/label/label.repository.ts` (only if a label lookup helper is
  missing)

### Contract
- `taskInclude` adds:
  ```ts
  labels: {
    include: { label: { select: { id: true, name: true, color: true } } },
  },
  _count: { select: { comments: { where: { deletedAt: null } } } },
  ```
- `TaskResponse` adds:
  ```ts
  labels: { id: string; name: string; color: string }[];
  commentCount: number;
  ```
- `toTaskResponse` maps `labels.map(l => l.label)` and
  `_count?.comments ?? 0`.
- `taskListSchema` adds `labelId: z.string().uuid().optional()`.
- `task.repository.findByProject` adds `labelId` param and:
  ```ts
  if (params.labelId) where.labels = { some: { labelId: params.labelId } };
  ```
- `task.service.listTasks` and `task.controller.listTasks` pass `labelId`.
- Attach/detach:
  - `POST /tasks/:id/labels/:labelId` and
    `DELETE /tasks/:id/labels/:labelId` in `task.routes.ts`, both
    `resolveTaskTenant` + `requirePermission(LABEL_ASSIGN)`.
  - Service verifies the label belongs to `req.organizationId` and is not
    deleted; `taskLabel.upsert` for attach, `deleteMany` for detach.
  - Audit `task.label_added` / `task.label_removed` (`entityType: 'task'`,
    `metadata: { labelId }`).

### Acceptance
```bash
npm run typecheck
npm run lint
```

### Commit
`feat(tasks): include labels, comment counts, and label filtering`

### Prompt
```text
Read docs/phase-2-plan.md and follow ONLY "Slice P2-9".

Read only:
- src/modules/task/task.repository.ts
- src/modules/task/task.service.ts
- src/modules/task/task.type.ts
- src/modules/task/task.dto.ts
- src/modules/task/task.routes.ts

Create/modify only:
- src/modules/task/task.repository.ts
- src/modules/task/task.service.ts
- src/modules/task/task.type.ts
- src/modules/task/task.dto.ts
- src/modules/task/task.routes.ts
- src/modules/task/task.controller.ts

Acceptance: npm run typecheck && npm run lint
Commit: feat(tasks): include labels, comment counts, and label filtering
```

---

## Slice P2-10 — Label + task integration tests

### Goal
Prove label CRUD, per-org uniqueness, attach/detach, task filtering, audit, and
cross-tenant denial.

### Read only
- `src/__tests__/integration/helpers.ts`
- `src/__tests__/integration/comments.test.ts`
- `src/__tests__/integration/cross-tenant.test.ts`
- `src/__tests__/integration/rbac.test.ts`
- `src/modules/label/label.routes.ts`
- `src/modules/task/task.routes.ts`

### Create/modify
- `src/__tests__/integration/labels.test.ts` (new)
- `src/__tests__/integration/cross-tenant.test.ts`
- `src/__tests__/integration/rbac.test.ts`
- `src/__tests__/integration/tasks.test.ts` or extend an existing task test for
  labels/commentCount/filter (choose the existing task test if present)

### Contract
`labels.test.ts` covers:
- CRUD + pagination; duplicate live name in same org → `409`;
- same name in another org is allowed; name reusable after delete;
- attach/detach idempotency; cross-org label rejected;
- task `?labelId=` filtering with correct pagination;
- task response includes `labels` + `commentCount`;
- cross-tenant and unknown ids → `404`;
- audit rows for label changes and task label add/remove.

Extend `cross-tenant.test.ts` and `rbac.test.ts` with label routes.

### Acceptance
```bash
npx vitest run src/__tests__/integration/labels.test.ts
```

### Commit
`test(labels): cover CRUD, task filtering, and tenant isolation`

### Prompt
```text
Read docs/phase-2-plan.md and follow ONLY "Slice P2-10".

Read only:
- src/__tests__/integration/helpers.ts
- src/__tests__/integration/comments.test.ts
- src/__tests__/integration/cross-tenant.test.ts
- src/__tests__/integration/rbac.test.ts
- src/modules/label/label.routes.ts
- src/modules/task/task.routes.ts

Create/modify only:
- src/__tests__/integration/labels.test.ts
- src/__tests__/integration/cross-tenant.test.ts
- src/__tests__/integration/rbac.test.ts

Acceptance: npx vitest run src/__tests__/integration/labels.test.ts
Commit: test(labels): cover CRUD, task filtering, and tenant isolation
```

---

## Slice P2-11 — Docs, OpenAPI, DoD

### Goal
Document the new modules and publish the contract.

### Read only
- `src/docs/openapi.ts` (only the task/organization path sections; use `grep -n`
  to find them — do not read the whole file)
- `docs/system_design.md` (only the Comment/Label and Permission Matrix
  sections)
- `docs/phase-2-plan.md`

### Create/modify
- `src/docs/openapi.ts`
- `docs/openapi.json` (generated)
- `docs/system_design.md`
- `docs/phase-2-plan.md` (tick the DoD boxes)

### Contract
- Add OpenAPI paths/schemas for comments and labels, including:
  - `/tasks/{id}/comments`, `/comments/{id}`;
  - `/organizations/{organizationId}/labels`, `/labels/{id}`;
  - `/tasks/{id}/labels/{labelId}`;
  - `Comment`, `Label`, and updated `Task` schemas.
- Document:
  - comment author/moderation rules and soft delete;
  - label per-org case-insensitive uniqueness, soft delete, name reuse;
  - attach/detach semantics and audit actions.
- Add the new permission rows to the matrix in `docs/system_design.md`.
- Run `npm run openapi:generate`.

### Acceptance
```bash
npm run openapi:generate
npm run typecheck
npm run lint
npm run build
```

### Commit
`docs(api): document comments and labels in OpenAPI and system design`

### Prompt
```text
Read docs/phase-2-plan.md and follow ONLY "Slice P2-11".

Read only:
- src/docs/openapi.ts (grep the task/organization sections; do not read it all)
- docs/system_design.md (Comment/Label and Permission Matrix sections only)
- docs/phase-2-plan.md

Create/modify only:
- src/docs/openapi.ts
- docs/openapi.json
- docs/system_design.md
- docs/phase-2-plan.md

Acceptance: npm run openapi:generate && npm run typecheck && npm run lint && npm run build
Commit: docs(api): document comments and labels in OpenAPI and system design
```

---

## Definition of done for Phase 2

- [ ] `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` pass.
- [ ] Comments: CRUD, permissions, soft delete, pagination, audit.
- [ ] Labels: CRUD, per-org uniqueness, attach/detach, task filtering, audit.
- [ ] Every new route returns `404` to non-members (no existence leak).
- [ ] OpenAPI contract and `docs/system_design.md` updated.
- [ ] Merged to `main` through a PR with green CI.

## Default decisions

- Comment moderation: author edits/deletes own; `OWNER`/`ADMIN` may moderate any.
- Label delete: soft delete; name reusable.
- Label assignment: dedicated `label:assign` permission.
- Attach/detach: `POST`/`DELETE /tasks/:id/labels/:labelId`, idempotent.
- Audit: comment and label events are recorded in the activity feed.
