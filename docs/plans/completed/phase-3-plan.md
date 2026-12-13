# Phase 3 — Redis, BullMQ & Background Workers

> **Status: complete and merged.** This is a historical plan; do not treat it
> as current requirements.
>
> Durable plan. Read this first in a new session. Implement **one slice per
> session** using `docs/implementation-playbook.md`.
>
> Phase 3 starts **after Phase 2 is merged**. It adds the operational layer:
> Redis-backed membership caching, BullMQ queues, a worker process, invite
> emails, outbound webhooks, and asynchronous project metrics.

## Goal

1. Stop hitting Postgres for the same membership role on every request.
2. Move slow side effects out of the HTTP request cycle into a worker:
   - project invite emails;
   - outbound webhooks when a task moves to `DONE`;
   - project progress metric recalculation.
3. Keep every existing guarantee: tenant isolation, RBAC, OCC, atomic audit,
   response envelope, and pagination.
4. Make Redis optional at runtime: if it is down, the API falls back to
   Postgres and keeps serving.

## Why this is Phase 3

Phase 1 hardened the API (multi-tenant isolation, RBAC, OCC, atomic audit).
Phase 2 completes the product surface (Comments + Labels). Only then do the
proposed jobs have real producers:

| Job | Producer after Phase 2 |
| --- | --- |
| Invite email | `POST /organizations/:id/members` already exists. |
| Task-done webhook | `PATCH /tasks/:id` already supports the `DONE` transition. |
| Project metrics | Tasks and projects already exist with statuses. |

Auth is stateless JWT access tokens plus hashed refresh tokens in Postgres, so
there is **no server-side session to cache**. The useful cache target is the
per-request membership role lookup.

## Out of scope

- Replacing the auth model with server-side sessions.
- A real email provider (SendGrid/Resend/SES). Phase 3 ships a `Mailer`
  interface with a console transport; a provider is a later slice.
- A transactional outbox. Webhook enqueue is best-effort after commit; the
  delivery log is the audit trail. A durable outbox is a future hardening item.
- Encrypting webhook secrets at rest. Secrets are generated with
  `crypto.randomBytes` and returned once; encryption is a future item.
- A UI, dashboards, or analytics product features.

## Current reality / dependencies

- No Redis, BullMQ, ioredis, mailer, webhook, or metrics code exists.
- `docker-compose.yml` and `.github/workflows/ci.yml` are Postgres-only.
- `src/config/env.ts` is the single config surface; extend it, do not read
  `process.env` elsewhere.
- `src/lib/prisma.ts` owns the Prisma client; `src/server.ts` owns graceful
  shutdown.
- `src/shared/middleware/tenant.ts#checkMembership` is the hot membership
  lookup to cache.
- `src/modules/organization/organization.service.ts` mutates memberships in
  `createOrganization`, `inviteMember`, `updateMemberRole`, `removeMember`, and
  `deleteOrganization` — every one must invalidate the cache.
- `src/modules/task/task.service.ts#updateTask` already computes status
  transitions and writes audit rows in a transaction; enqueue webhooks/metrics
  **after** the transaction commits.
- `src/modules/project/project.repository.ts#getProjectStats` and
  `project.service.ts#formatProjectResponse` already compute task counts
  synchronously; metrics caching wraps this.
- `src/__tests__/setup.ts` runs before test modules import `config`, so it can
  disable Redis/queues when no Redis is available.
- `src/__tests__/integration/helpers.ts` provides `registerAndLogin`,
  `createOrganization`, `createProject`, `createTask`, `createMember`,
  `getActivity`, and `assertTestDatabase`.

## Prerequisites

1. Phase 2 merged into `main`.
2. Branch from updated `main`:
   ```bash
   git checkout main && git pull origin main
   git checkout -b feature/redis-bullmq
   ```
3. Local services:
   ```bash
   docker compose up -d postgres redis
   ```
4. Test database ready (`taskflow_test`); see `src/__tests__/setup.ts`.
5. CI has a Redis service (added in Slice P3-1) and `REDIS_URL` set.

## Architecture decisions

- **One Redis, two connection styles.**
  - Cache: shared `ioredis` client with `lazyConnect`, short command retries,
    and `enableOfflineQueue: false`. Every cache call is best-effort.
  - BullMQ: a fresh `ioredis` connection per queue/worker with
    `maxRetriesPerRequest: null` (BullMQ requirement).
- **Cache positive memberships only.** Never cache a miss. A newly invited
  user must not be denied until TTL, and a removed user must not be allowed
  after invalidation.
- **Fail to Postgres, never fail open.** If Redis errors, read the DB. If the
  DB also says no membership, deny with the existing `404` behavior.
- **Invalidate on every membership mutation.** TTL (default 60s) is only a
  backstop for missed invalidation, not the primary correctness mechanism.
- **Enqueue after commit, best-effort.** A queue outage must not roll back a
  successful task update. Log and continue.
- **Worker is a second process.** `npm run worker` runs `src/worker.ts`; the
  API process never starts BullMQ workers.
- **Redis/queues are config-gated.** `REDIS_ENABLED=false` and
  `QUEUE_ENABLED=false` make the API run with no Redis at all. Tests use this
  when no Redis is present.

## Slice map

| Slice | Deliverable | Read ≤5 files | Acceptance |
| ----- | ----------- | ------------- | ---------- |
| P3-1 | Redis infra, config, client, health, Docker/CI | env, server, health ×3 | typecheck, lint, build |
| P3-2 | Membership cache + invalidation + tenant wiring | redis, env, org repo/service, tenant | typecheck, lint |
| P3-3 | Membership cache tests | cache, redis, helpers, rbac test, env | vitest membership-cache |
| P3-4 | Queue infra + mailer + invite email producer | env, redis, org service/repo, helpers | typecheck, lint |
| P3-5 | Email worker + worker entrypoint + tests | queue, mailer, email job, server, env | vitest email worker |
| P3-6 | Webhook schema, migration, permissions, HMAC | schema, permissions, migration, org routes | prisma generate, typecheck, lint |
| P3-7 | Webhook DTO/types/repository/service | label repo/service/dto/types, org repo | typecheck, lint |
| P3-8 | Webhook controller/routes/mount | label controller/routes/service, tenant, v1 | typecheck, lint |
| P3-9 | Webhook CRUD tests | helpers, labels test, webhook routes/dto/service | vitest webhooks |
| P3-10 | Webhook delivery worker + task DONE enqueue + tests | email worker, queue, task service, webhook repo, signature | vitest webhook worker |
| P3-11 | Async project metrics + endpoint + tests | project service/repo/routes, task service, queue | vitest metrics |
| P3-12 | Docs, OpenAPI, worker deployment, DoD | system design, this plan, openapi, env, compose | openapi:generate, test, build |

---

## Slice P3-1 — Redis infrastructure, config, health

### Goal
Add Redis to local/CI infrastructure, expose typed config, create the shared
client with graceful shutdown, and make `/ready` report database + Redis.

### Read only
- `src/config/env.ts`
- `src/server.ts`
- `src/modules/health/health.controller.ts`
- `src/modules/health/health.router.ts`
- `src/modules/health/health.service.ts`

### Create/modify
- `package.json` + `package-lock.json` (via `npm install ioredis bullmq`)
- `.env.example`
- `docker-compose.yml`
- `.github/workflows/ci.yml`
- `src/config/env.ts`
- `src/lib/redis.ts` (new)
- `src/modules/health/health.controller.ts`
- `src/modules/health/health.router.ts`
- `src/modules/health/health.service.ts`
- `src/server.ts`
- `src/__tests__/setup.ts`

### Contract

Install dependencies:
```bash
npm install ioredis bullmq
```

Extend `config` in `src/config/env.ts` (keep the existing `as const`):
```ts
redis: {
  enabled: process.env.REDIS_ENABLED !== 'false',
  url: process.env.REDIS_URL || 'redis://localhost:6379',
  membershipTtlSeconds: intFromEnv('REDIS_MEMBERSHIP_TTL_SECONDS', 60),
  projectMetricsTtlSeconds: intFromEnv('REDIS_PROJECT_METRICS_TTL_SECONDS', 300),
},
queue: {
  enabled: process.env.QUEUE_ENABLED !== 'false',
  concurrency: intFromEnv('WORKER_CONCURRENCY', 5),
},
webhooks: {
  timeoutMs: intFromEnv('WEBHOOK_TIMEOUT_MS', 5000),
  maxAttempts: intFromEnv('WEBHOOK_MAX_ATTEMPTS', 5),
},
```

`src/lib/redis.ts`:
```ts
import Redis from 'ioredis';
import { config } from '../config/env';
import { logger } from '../shared/utils/logger/logger';

/**
 * Shared cache connection. `enableOfflineQueue: false` makes a Redis outage
 * fail fast instead of buffering commands; callers fall back to Postgres.
 */
export const redis = new Redis(config.redis.url, {
  lazyConnect: true,
  maxRetriesPerRequest: 2,
  enableOfflineQueue: false,
  retryStrategy: (times) => Math.min(times * 200, 2000),
});

redis.on('error', (error) => {
  logger.warn('Redis connection error', { message: error.message });
});

export const connectRedis = async (): Promise<void> => {
  if (!config.redis.enabled) return;
  if (redis.status === 'wait') {
    try {
      await redis.connect();
    } catch (error) {
      // The API must still start: cache calls fall back to Postgres.
      logger.warn('Redis unavailable at startup; continuing without cache', {
        message: (error as Error).message,
      });
    }
  }
};

export const pingRedis = async (): Promise<boolean> => {
  if (!config.redis.enabled) return true;
  try {
    return (await redis.ping()) === 'PONG';
  } catch {
    return false;
  }
};

export const closeRedis = async (): Promise<void> => {
  if (redis.status === 'end') return;
  try {
    await redis.quit();
  } catch {
    redis.disconnect();
  }
};

/**
 * BullMQ requires `maxRetriesPerRequest: null` on its connections. Give every
 * queue/worker its own connection so a blocked worker cannot stall the cache.
 */
export const createBullConnection = (): Redis =>
  new Redis(config.redis.url, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
```

`src/__tests__/setup.ts` — after the database URL block, add:
```ts
// Redis/queues are opt-in for tests: CI sets REDIS_URL; a laptop without
// Redis runs the API tests with cache/queue code disabled.
if (process.env.REDIS_URL) {
  process.env.REDIS_ENABLED ??= 'true';
  process.env.QUEUE_ENABLED ??= 'true';
} else {
  process.env.REDIS_ENABLED ??= 'false';
  process.env.QUEUE_ENABLED ??= 'false';
}
```

Health:
- `health.service.ts` exports `getLiveness()` and `getReadiness()`.
- `getReadiness()` runs `prisma.$queryRaw\`SELECT 1\`` and `pingRedis()`;
  returns `{ status: 'ok', checks: { database: 'up', redis: enabled ? 'up' : 'disabled' } }`.
  On failure returns `{ status: 'error', checks }` and the controller sends
  `503`.
- `health.controller.ts` adds `getReady`; keeps `getHealth` for `/` and
  `/live`.
- `health.router.ts`: `/` and `/live` → `getHealth`; `/ready` → `getReady`.

`src/server.ts`:
```ts
import { closeRedis, connectRedis } from './lib/redis';

// inside gracefulShutdown, before prisma.$disconnect():
await closeRedis();

// Wrap startup in an async function: the project compiles to CommonJS under
// NodeNext, so top-level await is not allowed.
const start = async (): Promise<void> => {
  await connectRedis();
  app.listen(port, () => {
    logger.info(`Server running on port ${port}`);
    logger.info(`Environment: ${config.env}`);
    logger.info(`API Version: v${config.apiVersion}`);
  });
};

void start();
```

`docker-compose.yml` — add:
```yaml
  redis:
    image: redis:7-alpine
    container_name: taskflow-redis
    restart: unless-stopped
    ports:
      - "6379:6379"
    volumes:
      - redis_data:/data
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 5s
      timeout: 5s
      retries: 10
```
Add `redis_data:` to `volumes`, and `redis` to the `app` service's
`depends_on`.

`.github/workflows/ci.yml` — add a `redis` service:
```yaml
      redis:
        image: redis:7-alpine
        ports:
          - 6379:6379
        options: >-
          --health-cmd "redis-cli ping"
          --health-interval 5s
          --health-timeout 5s
          --health-retries 10
```
Add to `env`:
```yaml
      REDIS_URL: redis://localhost:6379
      REDIS_ENABLED: 'true'
      QUEUE_ENABLED: 'true'
```

`.env.example` — add:
```bash
# Redis / BullMQ (Phase 3)
REDIS_URL=redis://localhost:6379
REDIS_ENABLED=true
REDIS_MEMBERSHIP_TTL_SECONDS=60
REDIS_PROJECT_METRICS_TTL_SECONDS=300
QUEUE_ENABLED=true
WORKER_CONCURRENCY=5
WEBHOOK_TIMEOUT_MS=5000
WEBHOOK_MAX_ATTEMPTS=5
```

### Acceptance
```bash
npm run typecheck
npm run lint
npm run build
docker compose config >/dev/null
```

### Commit
`feat(infra): add Redis, config, readiness checks, and CI service`

### Prompt
```text
Read docs/plans/completed/phase-3-plan.md and follow ONLY "Slice P3-1".

Read only:
- src/config/env.ts
- src/server.ts
- src/modules/health/health.controller.ts
- src/modules/health/health.router.ts
- src/modules/health/health.service.ts

Create/modify only:
- package.json, package-lock.json (npm install ioredis bullmq)
- .env.example
- docker-compose.yml
- .github/workflows/ci.yml
- src/config/env.ts
- src/lib/redis.ts
- src/modules/health/health.controller.ts
- src/modules/health/health.router.ts
- src/modules/health/health.service.ts
- src/server.ts
- src/__tests__/setup.ts

Do not touch modules, routes, or business logic.
Acceptance: npm run typecheck && npm run lint && npm run build
Commit: feat(infra): add Redis, config, readiness checks, and CI service
```

---

## Slice P3-2 — Membership cache + invalidation + tenant wiring

### Goal
Cache `(userId, organizationId) → { id, role }` with a short TTL, invalidate on
every membership mutation, and use the cache in the tenant middleware.

### Read only
- `src/lib/redis.ts`
- `src/config/env.ts`
- `src/modules/organization/organization.repository.ts`
- `src/modules/organization/organization.service.ts`
- `src/shared/middleware/tenant.ts`

### Create/modify
- `src/modules/organization/membership.cache.ts` (new)
- `src/shared/middleware/tenant.ts`
- `src/modules/organization/organization.service.ts`

### Contract

`src/modules/organization/membership.cache.ts`:
```ts
import { MembershipRole } from '@prisma/client';
import { redis } from '../../lib/redis';
import { config } from '../../config/env';
import { logger } from '../../shared/utils/logger/logger';
import * as repository from './organization.repository';

export interface CachedMembership {
  id: string;
  role: MembershipRole;
}

const membershipKey = (userId: string, organizationId: string) =>
  `membership:${organizationId}:${userId}`;
const organizationIndexKey = (organizationId: string) =>
  `membership:org:${organizationId}`;

const safe = async (action: () => Promise<unknown>, message: string) => {
  try {
    await action();
  } catch (error) {
    logger.warn(message, { message: (error as Error).message });
  }
};

export const getMembership = async (
  userId: string,
  organizationId: string,
): Promise<CachedMembership | null> => {
  if (!config.redis.enabled) {
    return repository.getUserRole(userId, organizationId);
  }

  try {
    const cached = await redis.get(membershipKey(userId, organizationId));
    if (cached) return JSON.parse(cached) as CachedMembership;
  } catch (error) {
    logger.warn('Membership cache read failed; falling back to Postgres', {
      message: (error as Error).message,
    });
  }

  const membership = await repository.getUserRole(userId, organizationId);
  if (!membership) return null; // Never cache a miss.

  const payload: CachedMembership = { id: membership.id, role: membership.role };
  await safe(async () => {
    await redis.set(
      membershipKey(userId, organizationId),
      JSON.stringify(payload),
      'EX',
      config.redis.membershipTtlSeconds,
    );
    await redis.sadd(organizationIndexKey(organizationId), userId);
    await redis.expire(
      organizationIndexKey(organizationId),
      config.redis.membershipTtlSeconds,
    );
  }, 'Membership cache write failed');

  return payload;
};

export const invalidateMembership = async (
  userId: string,
  organizationId: string,
): Promise<void> => {
  if (!config.redis.enabled) return;
  await safe(async () => {
    await redis.del(membershipKey(userId, organizationId));
    await redis.srem(organizationIndexKey(organizationId), userId);
  }, 'Membership cache invalidation failed');
};

export const invalidateOrganizationMemberships = async (
  organizationId: string,
): Promise<void> => {
  if (!config.redis.enabled) return;
  await safe(async () => {
    const userIds = await redis.smembers(organizationIndexKey(organizationId));
    if (userIds.length > 0) {
      await redis.del(
        ...userIds.map((userId) => membershipKey(userId, organizationId)),
      );
    }
    await redis.del(organizationIndexKey(organizationId));
  }, 'Organization membership cache invalidation failed');
};
```

`src/shared/middleware/tenant.ts`:
- Import `getMembership` from
  `../../modules/organization/membership.cache`.
- Replace `orgRepository.getUserRole(userId, organizationId)` inside
  `checkMembership` with `getMembership(userId, organizationId)`.
- Keep the `orgRepository.findById` existence check and the existing `404`
  behavior. Do not change `requirePermission`.

`src/modules/organization/organization.service.ts`:
- Import `invalidateMembership` and `invalidateOrganizationMemberships`.
- After `addMember` in `createOrganization`: invalidate the owner.
- After `addMember` in `inviteMember`: invalidate the invited user.
- After `updateMemberRole`: invalidate the target user.
- After `removeMember`: invalidate the target user.
- After the soft delete in `deleteOrganization`: invalidate all members.
- Invalidation is best-effort; do not await failures into the response. The
  helpers already swallow Redis errors.

### Acceptance
```bash
npm run typecheck
npm run lint
```

### Commit
`feat(cache): cache membership roles with invalidation`

### Prompt
```text
Read docs/plans/completed/phase-3-plan.md and follow ONLY "Slice P3-2".

Read only:
- src/lib/redis.ts
- src/config/env.ts
- src/modules/organization/organization.repository.ts
- src/modules/organization/organization.service.ts
- src/shared/middleware/tenant.ts

Create/modify only:
- src/modules/organization/membership.cache.ts
- src/shared/middleware/tenant.ts
- src/modules/organization/organization.service.ts

Do not change the permission matrix, routes, or other modules.
Acceptance: npm run typecheck && npm run lint
Commit: feat(cache): cache membership roles with invalidation
```

---

## Slice P3-3 — Membership cache tests

### Goal
Prove cache hits, invalidation on role change/removal, no negative caching, and
Postgres fallback when Redis fails.

### Read only
- `src/modules/organization/membership.cache.ts`
- `src/lib/redis.ts`
- `src/__tests__/integration/helpers.ts`
- `src/__tests__/integration/rbac.test.ts`
- `src/config/env.ts`

### Create/modify
- `src/__tests__/integration/membership-cache.test.ts` (new)

### Contract

- `describe.skipIf(!process.env.REDIS_URL)` so a laptop without Redis skips.
- `beforeEach`: delete only this suite's keys:
  ```ts
  const keys = await redis.keys('membership:*');
  if (keys.length) await redis.del(...keys);
  ```
- Use `assertTestDatabase()` in `beforeAll`.
- Test cases:
  1. **Cache hit:** call `getMembership(user.id, orgId)` twice; spy on
     `organizationRepository.getUserRole` and assert it ran once.
  2. **Role change invalidates:** promote a `MEMBER` to `ADMIN` via
     `PUT /api/v1/organizations/:id/members/:userId/role`, then
     `getMembership` returns `ADMIN` immediately (no TTL wait).
  3. **Removal invalidates:** remove the member via
     `DELETE /api/v1/organizations/:id/members/:userId`, then
     `getMembership` returns `null`.
  4. **No negative caching:** call `getMembership` for a non-member twice;
     assert the repository ran twice and `redis.get` never returned a value.
  5. **Redis failure falls back:** `vi.spyOn(redis, 'get').mockRejectedValueOnce(
     new Error('redis down'))`; `getMembership` still returns the DB role.
- Use `createMember(owner.token, orgId, 'MEMBER')` and the owner from
  `registerAndLogin()`.

### Acceptance
```bash
npx vitest run src/__tests__/integration/membership-cache.test.ts
```

### Commit
`test(cache): cover membership cache invalidation and fallback`

### Prompt
```text
Read docs/plans/completed/phase-3-plan.md and follow ONLY "Slice P3-3".

Read only:
- src/modules/organization/membership.cache.ts
- src/lib/redis.ts
- src/__tests__/integration/helpers.ts
- src/__tests__/integration/rbac.test.ts
- src/config/env.ts

Create only:
- src/__tests__/integration/membership-cache.test.ts

Acceptance: npx vitest run src/__tests__/integration/membership-cache.test.ts
Commit: test(cache): cover membership cache invalidation and fallback
```

---

## Slice P3-4 — Queue infrastructure, mailer, invite email producer

### Goal
Add BullMQ queue helpers, a provider-agnostic `Mailer`, and enqueue an invite
email after a member is added.

### Read only
- `src/config/env.ts`
- `src/lib/redis.ts`
- `src/modules/organization/organization.service.ts`
- `src/modules/organization/organization.repository.ts`
- `src/shared/utils/logger/logger.ts`

### Create/modify
- `src/lib/queue.ts` (new)
- `src/shared/mailer/mailer.ts` (new)
- `src/jobs/email.job.ts` (new)
- `src/modules/organization/organization.service.ts`
- `package.json` (add `worker` scripts)

### Contract

`src/lib/queue.ts`:
```ts
import { Queue } from 'bullmq';
import { createBullConnection } from './redis';

export const QUEUE_NAMES = {
  emails: 'emails',
  webhooks: 'webhooks',
  projectMetrics: 'project-metrics',
} as const;

const queues = new Map<string, Queue>();

export const getQueue = (name: string): Queue => {
  const existing = queues.get(name);
  if (existing) return existing;

  const queue = new Queue(name, {
    connection: createBullConnection(),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: 100,
      removeOnFail: 500,
    },
  });
  queues.set(name, queue);
  return queue;
};

export const closeQueues = async (): Promise<void> => {
  await Promise.all([...queues.values()].map((queue) => queue.close()));
  queues.clear();
};
```

`src/shared/mailer/mailer.ts`:
```ts
import { logger } from '../utils/logger/logger';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/**
 * Development transport. Replace with a real provider (Resend/SES/SMTP)
 * behind this interface without touching the queue or services.
 */
class ConsoleMailer implements Mailer {
  async send(message: MailMessage): Promise<void> {
    logger.info('mail.sent (console transport)', {
      to: message.to,
      subject: message.subject,
    });
  }
}

export const mailer: Mailer = new ConsoleMailer();
```

`src/jobs/email.job.ts`:
```ts
import { config } from '../config/env';
import { getQueue, QUEUE_NAMES } from '../lib/queue';
import { logger } from '../shared/utils/logger/logger';

export interface InviteEmailJob {
  to: string;
  organizationName: string;
  role: string;
}

export const enqueueInviteEmail = async (data: InviteEmailJob): Promise<void> => {
  if (!config.queue.enabled) return;
  try {
    await getQueue(QUEUE_NAMES.emails).add('invite', data);
  } catch (error) {
    logger.warn('Failed to enqueue invite email', {
      message: (error as Error).message,
      to: data.to,
    });
  }
};
```

`organization.service.ts#inviteMember`: after `repository.addMember(...)`,
call:
```ts
await enqueueInviteEmail({
  to: user.email,
  organizationName: organization.name,
  role: membership.role,
});
```
Do not fail the invite if enqueueing fails (`enqueueInviteEmail` already
swallows errors).

`package.json` scripts:
```json
"worker": "tsx src/worker.ts",
"worker:start": "node dist/worker.js"
```

### Acceptance
```bash
npm run typecheck
npm run lint
```

### Commit
`feat(queue): add queue helpers, mailer, and invite email producer`

### Prompt
```text
Read docs/plans/completed/phase-3-plan.md and follow ONLY "Slice P3-4".

Read only:
- src/config/env.ts
- src/lib/redis.ts
- src/modules/organization/organization.service.ts
- src/modules/organization/organization.repository.ts
- src/shared/utils/logger/logger.ts

Create/modify only:
- src/lib/queue.ts
- src/shared/mailer/mailer.ts
- src/jobs/email.job.ts
- src/modules/organization/organization.service.ts
- package.json

Do not add a real email provider.
Acceptance: npm run typecheck && npm run lint
Commit: feat(queue): add queue helpers, mailer, and invite email producer
```

---

## Slice P3-5 — Email worker, worker entrypoint, tests

### Goal
Run a separate worker process that consumes invite emails, with retries,
logging, and graceful shutdown.

### Read only
- `src/lib/queue.ts`
- `src/shared/mailer/mailer.ts`
- `src/jobs/email.job.ts`
- `src/server.ts`
- `src/config/env.ts`

### Create/modify
- `src/jobs/email.worker.ts` (new)
- `src/worker.ts` (new)
- `src/__tests__/unit/email.worker.test.ts` (new)

### Contract

`src/jobs/email.worker.ts`:
```ts
import { Job, Worker } from 'bullmq';
import { config } from '../config/env';
import { createBullConnection } from '../lib/redis';
import { mailer } from '../shared/mailer/mailer';
import { logger } from '../shared/utils/logger/logger';
import { InviteEmailJob } from './email.job';
import { QUEUE_NAMES } from '../lib/queue';

export const processEmailJob = async (job: Job): Promise<void> => {
  if (job.name !== 'invite') {
    logger.warn('Unknown email job', { name: job.name });
    return;
  }

  const data = job.data as InviteEmailJob;
  await mailer.send({
    to: data.to,
    subject: `You were added to ${data.organizationName}`,
    text: `You now have the ${data.role} role in ${data.organizationName}.`,
  });
};

export const createEmailWorker = (): Worker =>
  new Worker(QUEUE_NAMES.emails, processEmailJob, {
    connection: createBullConnection(),
    concurrency: config.queue.concurrency,
  });
```

`src/worker.ts`:
```ts
import { Worker } from 'bullmq';
import { config } from './config/env';
import { prisma } from './lib/prisma';
import { closeQueues } from './lib/queue';
import { closeRedis } from './lib/redis';
import { createEmailWorker } from './jobs/email.worker';
import { logger } from './shared/utils/logger/logger';

if (!config.queue.enabled) {
  logger.warn('QUEUE_ENABLED=false; worker exiting');
  process.exit(0);
}

const workers: Worker[] = [createEmailWorker()];

for (const worker of workers) {
  worker.on('completed', (job) => {
    logger.info('Job completed', { queue: worker.name, jobId: job.id });
  });
  worker.on('failed', (job, error) => {
    logger.error('Job failed', {
      queue: worker.name,
      jobId: job?.id,
      message: error.message,
    });
  });
}

const shutdown = async (signal: string) => {
  logger.info(`Worker received ${signal}; shutting down`);
  await Promise.all(workers.map((worker) => worker.close()));
  await closeQueues();
  await closeRedis();
  await prisma.$disconnect();
  process.exit(0);
};

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

logger.info('Worker started', { workers: workers.map((worker) => worker.name) });
```

`src/__tests__/unit/email.worker.test.ts`:
- Spy on `mailer.send` (`vi.spyOn(mailer, 'send').mockResolvedValue()`).
- Call `processEmailJob({ name: 'invite', data: {...} } as unknown as Job)`.
- Assert the message `to`, `subject`, and `text`.
- Assert an unknown job name does not call `mailer.send`.
- No Redis needed; do not start a `Worker`.

### Acceptance
```bash
npx vitest run src/__tests__/unit/email.worker.test.ts
npm run typecheck
npm run lint
```

### Commit
`feat(worker): process invite emails in a BullMQ worker`

### Prompt
```text
Read docs/plans/completed/phase-3-plan.md and follow ONLY "Slice P3-5".

Read only:
- src/lib/queue.ts
- src/shared/mailer/mailer.ts
- src/jobs/email.job.ts
- src/server.ts
- src/config/env.ts

Create/modify only:
- src/jobs/email.worker.ts
- src/worker.ts
- src/__tests__/unit/email.worker.test.ts

Acceptance: npx vitest run src/__tests__/unit/email.worker.test.ts && npm run typecheck && npm run lint
Commit: feat(worker): process invite emails in a BullMQ worker
```

---

## Slice P3-6 — Webhook schema, migration, permissions, HMAC

### Goal
Add webhook endpoint/delivery tables, a management permission, and the HMAC
signature helper.

### Read only
- `prisma/schema.prisma`
- `src/shared/auth/permissions.ts`
- `prisma/migrations/20261205120000_p3_production_hardening/migration.sql`
- `src/modules/organization/organization.routes.ts`

### Create/modify
- `prisma/schema.prisma`
- `prisma/migrations/<timestamp>_add_webhooks/migration.sql` (new)
- `src/shared/auth/permissions.ts`
- `src/shared/utils/webhook-signature.ts` (new)

### Contract

Models:
```prisma
model WebhookEndpoint {
  id             String    @id @default(uuid())
  organizationId String
  url            String
  secret         String
  events         String[]  @default(["task.done"])
  active         Boolean   @default(true)
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt
  deletedAt      DateTime?

  organization   Organization     @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  deliveries     WebhookDelivery[]

  @@index([organizationId])
  @@map("webhook_endpoints")
}

model WebhookDelivery {
  id             String    @id @default(uuid())
  endpointId     String
  event          String
  payload        Json
  status         String    @default("PENDING")
  responseStatus Int?
  responseBody   String?
  attempts       Int       @default(0)
  lastError      String?
  createdAt      DateTime  @default(now())
  deliveredAt    DateTime?

  endpoint       WebhookEndpoint @relation(fields: [endpointId], references: [id], onDelete: Cascade)

  @@index([endpointId, createdAt])
  @@index([status])
  @@map("webhook_deliveries")
}
```

Add `webhookEndpoints WebhookEndpoint[]` to `Organization`.

Migration:
```bash
npx prisma migrate dev --create-only --name add_webhooks
npx prisma migrate dev
```

Permissions:
```ts
WEBHOOK_MANAGE: 'webhook:manage',
```
Add to `OWNER` (automatic via `Object.values`) and `ADMIN` only. `MANAGER`,
`MEMBER`, `GUEST` do not get it.

`src/shared/utils/webhook-signature.ts`:
```ts
import { createHmac, timingSafeEqual } from 'node:crypto';

export const signWebhookPayload = (
  secret: string,
  timestamp: string,
  body: string,
): string =>
  createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

export const verifyWebhookSignature = (
  secret: string,
  timestamp: string,
  body: string,
  signature: string,
): boolean => {
  const expected = Buffer.from(signWebhookPayload(secret, timestamp, body), 'hex');
  const received = Buffer.from(signature, 'hex');
  return (
    expected.length === received.length && timingSafeEqual(expected, received)
  );
};
```

### Acceptance
```bash
npx prisma generate
npm run typecheck
npm run lint
```

### Commit
`feat(webhooks): add webhook models, permissions, and HMAC helper`

### Prompt
```text
Read docs/plans/completed/phase-3-plan.md and follow ONLY "Slice P3-6".

Read only:
- prisma/schema.prisma
- src/shared/auth/permissions.ts
- prisma/migrations/20261205120000_p3_production_hardening/migration.sql
- src/modules/organization/organization.routes.ts

Create/modify only:
- prisma/schema.prisma
- prisma/migrations/<timestamp>_add_webhooks/migration.sql
- src/shared/auth/permissions.ts
- src/shared/utils/webhook-signature.ts

Acceptance: npx prisma generate && npm run typecheck && npm run lint
Commit: feat(webhooks): add webhook models, permissions, and HMAC helper
```

---

## Slice P3-7 — Webhook DTO, types, repository, service

### Goal
Implement webhook endpoint CRUD logic with one-time secrets and audit rows.

### Read only
- `src/modules/label/label.repository.ts`
- `src/modules/label/label.service.ts`
- `src/modules/label/label.dto.ts`
- `src/modules/label/label.type.ts`
- `src/modules/activity/activity.repository.ts`

### Create/modify
- `src/modules/webhook/webhook.dto.ts` (new)
- `src/modules/webhook/webhook.types.ts` (new)
- `src/modules/webhook/webhook.repository.ts` (new)
- `src/modules/webhook/webhook.service.ts` (new)

### Contract

DTO:
```ts
import { z } from 'zod';

export const webhookEventSchema = z.enum(['task.done']);

export const createWebhookSchema = z.object({
  url: z.string().url(),
  events: z.array(webhookEventSchema).min(1).default(['task.done']),
  active: z.boolean().optional(),
});

export const updateWebhookSchema = z
  .object({
    url: z.string().url().optional(),
    events: z.array(webhookEventSchema).min(1).optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required',
  });

export const webhookListSchema = z.object({
  page: z.coerce.number().int().positive().default(1).optional(),
  limit: z.coerce.number().int().positive().max(100).default(20).optional(),
});

export type CreateWebhookDto = z.infer<typeof createWebhookSchema>;
export type UpdateWebhookDto = z.infer<typeof updateWebhookSchema>;
```

Types:
```ts
export interface WebhookEndpointResponse {
  id: string;
  organizationId: string;
  url: string;
  events: string[];
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface WebhookEndpointWithSecret extends WebhookEndpointResponse {
  secret: string;
}
```

Repository (`Prisma.TransactionClient | typeof prisma` for writes):
- `create(db, data: { organizationId; url; secret; events; active })`
- `findByOrganization(organizationId, { skip, take })` → `{ endpoints, total }`
- `findByIdInOrganization(id, organizationId)` (only `deletedAt: null`)
- `update(db, id, data)`
- `softDelete(db, id)`
- `findActiveByOrganizationAndEvent(organizationId, event)`
- `createDelivery({ endpointId, event, payload })`
- `updateDelivery(id, data)`

Service:
- `createWebhookEndpoint(organizationId, actorId, data)`:
  - `secret = randomBytes(32).toString('hex')` from `node:crypto`.
  - Transaction: create endpoint + `activityRepository.record(tx, { ...,
    entityType: 'webhook', entityId: endpoint.id, action: 'webhook.created',
    metadata: { url, events } })`.
  - Return `{ ...endpoint }` including `secret` **once**.
- `listWebhookEndpoints(organizationId, params)`: pagination via
  `buildPaginatedResponse`, map to `WebhookEndpointResponse` (no secret).
- `updateWebhookEndpoint(id, organizationId, actorId, data)`:
  - 404 if not found in org.
  - Transaction: update + audit `webhook.updated`.
  - Return response without secret.
- `deleteWebhookEndpoint(id, organizationId, actorId)`:
  - 404 if not found.
  - Transaction: soft delete + audit `webhook.deleted`.
- `rotateWebhookSecret(id, organizationId, actorId)`:
  - 404 if not found.
  - Transaction: update secret + audit `webhook.secret_rotated`.
  - Return `{ id, secret }` once.

Use `NotFoundError` for cross-org/missing ids. Do not leak existence.

### Acceptance
```bash
npm run typecheck
npm run lint
```

### Commit
`feat(webhooks): add endpoint service with one-time secrets and audit`

### Prompt
```text
Read docs/plans/completed/phase-3-plan.md and follow ONLY "Slice P3-7".

Read only:
- src/modules/label/label.repository.ts
- src/modules/label/label.service.ts
- src/modules/label/label.dto.ts
- src/modules/label/label.type.ts
- src/modules/activity/activity.repository.ts

Create only:
- src/modules/webhook/webhook.dto.ts
- src/modules/webhook/webhook.types.ts
- src/modules/webhook/webhook.repository.ts
- src/modules/webhook/webhook.service.ts

Do not touch controllers, routes, or other modules.
Acceptance: npm run typecheck && npm run lint
Commit: feat(webhooks): add endpoint service with one-time secrets and audit
```

---

## Slice P3-8 — Webhook controller, routes, mount

### Goal
Expose webhook endpoint management under the organization resource.

### Read only
- `src/modules/label/label.controller.ts`
- `src/modules/label/label.routes.ts`
- `src/modules/label/label.service.ts`
- `src/shared/middleware/tenant.ts`
- `src/routes/v1.ts`

### Create/modify
- `src/modules/webhook/webhook.controller.ts` (new)
- `src/modules/webhook/webhook.routes.ts` (new)
- `src/routes/v1.ts`

### Contract

Controller uses `asyncHandler`, `sendSuccess`, `sendCreated`, `sendNoContent`
exactly like the label/task controllers.

Routes (mounted under `/organizations`):
| Method | Path | Guards |
| ------ | ---- | ------ |
| GET | `/:organizationId/webhooks` | `requireOrgMembership('organizationId')`, `requirePermission(WEBHOOK_MANAGE)`, query validation |
| POST | `/:organizationId/webhooks` | same + `idempotency()`, `validate(createWebhookSchema)` |
| PATCH | `/:organizationId/webhooks/:id` | same + `validate(updateWebhookSchema)` |
| DELETE | `/:organizationId/webhooks/:id` | same |
| POST | `/:organizationId/webhooks/:id/rotate-secret` | same |

- `sendCreated` Location: `/api/v1/organizations/${organizationId}/webhooks/${id}`.
- The service verifies `:id` belongs to `:organizationId`; a foreign id returns
  `404`.
- Mount in `src/routes/v1.ts`:
  ```ts
  import { organizationWebhookRoutes } from '../modules/webhook/webhook.routes';
  v1.use('/organizations', organizationWebhookRoutes);
  ```

### Acceptance
```bash
npm run typecheck
npm run lint
```

### Commit
`feat(webhooks): expose webhook management routes`

### Prompt
```text
Read docs/plans/completed/phase-3-plan.md and follow ONLY "Slice P3-8".

Read only:
- src/modules/label/label.controller.ts
- src/modules/label/label.routes.ts
- src/modules/label/label.service.ts
- src/shared/middleware/tenant.ts
- src/routes/v1.ts

Create/modify only:
- src/modules/webhook/webhook.controller.ts
- src/modules/webhook/webhook.routes.ts
- src/routes/v1.ts

Acceptance: npm run typecheck && npm run lint
Commit: feat(webhooks): expose webhook management routes
```

---

## Slice P3-9 — Webhook CRUD tests

### Goal
Prove endpoint CRUD, one-time secret exposure, RBAC, cross-tenant denial, and
audit rows.

### Read only
- `src/__tests__/integration/helpers.ts`
- `src/__tests__/integration/labels.test.ts`
- `src/modules/webhook/webhook.routes.ts`
- `src/modules/webhook/webhook.dto.ts`
- `src/modules/webhook/webhook.service.ts`

### Create/modify
- `src/__tests__/integration/webhooks.test.ts` (new)

### Contract

Use `assertTestDatabase`, `registerAndLogin`, `createOrganization`,
`createMember`, `getActivity`.

Cover:
- create returns `201` with a `secret` (64 hex chars);
- list returns the endpoint **without** `secret`;
- update changes `url`/`events`/`active`;
- rotate returns a new secret and the old one no longer verifies;
- delete is soft: the endpoint disappears from list and a second delete is
  `404`;
- same URL can be reused in another organization;
- `MANAGER`/`MEMBER`/`GUEST` get `403`; non-members get `404`;
- unknown id and cross-org id both `404`;
- audit rows: `webhook.created`, `webhook.updated`, `webhook.deleted`,
  `webhook.secret_rotated` with `entityType: 'webhook'`.

### Acceptance
```bash
npx vitest run src/__tests__/integration/webhooks.test.ts
```

### Commit
`test(webhooks): cover CRUD, secrets, RBAC, and tenant isolation`

### Prompt
```text
Read docs/plans/completed/phase-3-plan.md and follow ONLY "Slice P3-9".

Read only:
- src/__tests__/integration/helpers.ts
- src/__tests__/integration/labels.test.ts
- src/modules/webhook/webhook.routes.ts
- src/modules/webhook/webhook.dto.ts
- src/modules/webhook/webhook.service.ts

Create only:
- src/__tests__/integration/webhooks.test.ts

Acceptance: npx vitest run src/__tests__/integration/webhooks.test.ts
Commit: test(webhooks): cover CRUD, secrets, RBAC, and tenant isolation
```

---

## Slice P3-10 — Webhook delivery worker + task DONE enqueue + tests

### Goal
Enqueue a `task.done` event after a task transitions to `DONE`, deliver it to
active endpoints with an HMAC signature, and record every delivery attempt.

### Read only
- `src/jobs/email.worker.ts`
- `src/lib/queue.ts`
- `src/modules/task/task.service.ts`
- `src/modules/webhook/webhook.repository.ts`
- `src/shared/utils/webhook-signature.ts`

### Create/modify
- `src/jobs/webhook.job.ts` (new)
- `src/jobs/webhook.worker.ts` (new)
- `src/modules/task/task.service.ts`
- `src/worker.ts`
- `src/__tests__/integration/webhook-worker.test.ts` (new)

### Contract

`src/jobs/webhook.job.ts`:
```ts
import { config } from '../config/env';
import { getQueue, QUEUE_NAMES } from '../lib/queue';
import { logger } from '../shared/utils/logger/logger';

export interface TaskDoneWebhookJob {
  organizationId: string;
  projectId: string;
  taskId: string;
  title: string;
  actorId: string;
}

export const enqueueTaskDoneWebhook = async (
  data: TaskDoneWebhookJob,
): Promise<void> => {
  if (!config.queue.enabled) return;
  try {
    await getQueue(QUEUE_NAMES.webhooks).add('task.done', data, {
      attempts: config.webhooks.maxAttempts,
      backoff: { type: 'exponential', delay: 1000 },
    });
  } catch (error) {
    logger.warn('Failed to enqueue task.done webhook', {
      message: (error as Error).message,
      taskId: data.taskId,
    });
  }
};
```

`task.service.ts#updateTask`:
- Detect `const movedToDone = task.status !== TaskStatus.DONE &&
  patch.status === TaskStatus.DONE;` before the transaction.
- After the transaction commits, call `await enqueueTaskDoneWebhook({
  organizationId, projectId: task.projectId, taskId, title: updated.title,
  actorId: actor.userId })` when `movedToDone`.
- Enqueue failure must not fail the request.

`src/jobs/webhook.worker.ts`:
```ts
import { Job, Worker } from 'bullmq';
import { config } from '../config/env';
import { createBullConnection } from '../lib/redis';
import { QUEUE_NAMES } from '../lib/queue';
import * as repository from '../modules/webhook/webhook.repository';
import { signWebhookPayload } from '../shared/utils/webhook-signature';
import { logger } from '../shared/utils/logger/logger';
import { TaskDoneWebhookJob } from './webhook.job';

export const processWebhookJob = async (job: Job): Promise<void> => {
  if (job.name !== 'task.done') {
    logger.warn('Unknown webhook job', { name: job.name });
    return;
  }

  const data = job.data as TaskDoneWebhookJob;
  const endpoints = await repository.findActiveByOrganizationAndEvent(
    data.organizationId,
    'task.done',
  );

  const payload = {
    event: 'task.done',
    organizationId: data.organizationId,
    projectId: data.projectId,
    task: { id: data.taskId, title: data.title },
    actorId: data.actorId,
    occurredAt: new Date().toISOString(),
  };
  const body = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const failures: Error[] = [];

  for (const endpoint of endpoints) {
    const delivery = await repository.createDelivery({
      endpointId: endpoint.id,
      event: 'task.done',
      payload,
    });

    try {
      const response = await fetch(endpoint.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-taskflow-event': 'task.done',
          'x-taskflow-delivery': delivery.id,
          'x-taskflow-timestamp': timestamp,
          'x-taskflow-signature': `sha256=${signWebhookPayload(endpoint.secret, timestamp, body)}`,
        },
        body,
        signal: AbortSignal.timeout(config.webhooks.timeoutMs),
      });

      const responseBody = (await response.text()).slice(0, 2000);
      if (!response.ok) {
        throw new Error(`Webhook responded ${response.status}`);
      }
      await repository.updateDelivery(delivery.id, {
        status: 'SUCCESS',
        responseStatus: response.status,
        responseBody,
        attempts: job.attemptsMade + 1,
        deliveredAt: new Date(),
      });
    } catch (error) {
      const message = (error as Error).message;
      failures.push(error as Error);
      await repository.updateDelivery(delivery.id, {
        status: 'FAILED',
        attempts: job.attemptsMade + 1,
        lastError: message,
      });
    }
  }

  if (failures.length > 0) {
    throw new Error(`${failures.length} webhook delivery attempt(s) failed`);
  }
};

export const createWebhookWorker = (): Worker =>
  new Worker(QUEUE_NAMES.webhooks, processWebhookJob, {
    connection: createBullConnection(),
    concurrency: config.queue.concurrency,
  });
```

`src/worker.ts`: import `createWebhookWorker` and add it to `workers`.

`src/__tests__/integration/webhook-worker.test.ts`:
- Create an organization + endpoint row directly via Prisma (or via the API).
- `vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('ok', { status: 200 })))`.
- Call `processWebhookJob({ name: 'task.done', data, attemptsMade: 0 } as unknown as Job)`.
- Assert `fetch` called once, the `x-taskflow-signature` header matches
  `signWebhookPayload(secret, timestamp, body)`, and the delivery row is
  `SUCCESS`.
- Test a `500` response: `processWebhookJob` rejects and the delivery row is
  `FAILED` with `lastError`.
- Test an inactive endpoint is skipped.

### Acceptance
```bash
npx vitest run src/__tests__/integration/webhook-worker.test.ts
npm run typecheck
npm run lint
```

### Commit
`feat(webhooks): deliver signed task.done webhooks from a worker`

### Prompt
```text
Read docs/plans/completed/phase-3-plan.md and follow ONLY "Slice P3-10".

Read only:
- src/jobs/email.worker.ts
- src/lib/queue.ts
- src/modules/task/task.service.ts
- src/modules/webhook/webhook.repository.ts
- src/shared/utils/webhook-signature.ts

Create/modify only:
- src/jobs/webhook.job.ts
- src/jobs/webhook.worker.ts
- src/modules/task/task.service.ts
- src/worker.ts
- src/__tests__/integration/webhook-worker.test.ts

Acceptance: npx vitest run src/__tests__/integration/webhook-worker.test.ts && npm run typecheck && npm run lint
Commit: feat(webhooks): deliver signed task.done webhooks from a worker
```

---

## Slice P3-11 — Async project metrics

### Goal
Cache project progress metrics in Redis, recompute them in a worker when tasks
change, and expose `GET /projects/:id/metrics`.

### Read only
- `src/modules/project/project.service.ts`
- `src/modules/project/project.repository.ts`
- `src/modules/project/project.routes.ts`
- `src/modules/task/task.service.ts`
- `src/lib/queue.ts`

### Create/modify
- `src/modules/project/project.metrics.ts` (new)
- `src/jobs/metrics.job.ts` (new)
- `src/jobs/metrics.worker.ts` (new)
- `src/modules/project/project.service.ts`
- `src/modules/project/project.controller.ts`
- `src/modules/project/project.routes.ts`
- `src/modules/task/task.service.ts`
- `src/worker.ts`
- `src/__tests__/integration/project-metrics.test.ts` (new)

### Contract

`src/modules/project/project.metrics.ts`:
```ts
import { TaskStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { redis } from '../../lib/redis';
import { config } from '../../config/env';
import { logger } from '../../shared/utils/logger/logger';

export interface ProjectMetrics {
  projectId: string;
  total: number;
  counts: Record<TaskStatus, number>;
  completionRate: number;
  updatedAt: string;
}

const metricsKey = (projectId: string) => `project:${projectId}:metrics`;

const emptyCounts = (): Record<TaskStatus, number> => ({
  [TaskStatus.TODO]: 0,
  [TaskStatus.IN_PROGRESS]: 0,
  [TaskStatus.IN_REVIEW]: 0,
  [TaskStatus.DONE]: 0,
  [TaskStatus.CANCELLED]: 0,
});

export const computeProjectMetrics = async (
  projectId: string,
): Promise<ProjectMetrics> => {
  const grouped = await prisma.task.groupBy({
    by: ['status'],
    where: { projectId, deletedAt: null },
    _count: { id: true },
  });

  const counts = emptyCounts();
  for (const row of grouped) {
    counts[row.status] = row._count.id;
  }
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);

  return {
    projectId,
    total,
    counts,
    completionRate: total === 0 ? 0 : counts[TaskStatus.DONE] / total,
    updatedAt: new Date().toISOString(),
  };
};

export const getProjectMetrics = async (
  projectId: string,
): Promise<ProjectMetrics> => {
  if (config.redis.enabled) {
    try {
      const cached = await redis.get(metricsKey(projectId));
      if (cached) return JSON.parse(cached) as ProjectMetrics;
    } catch (error) {
      logger.warn('Project metrics cache read failed', {
        message: (error as Error).message,
      });
    }
  }

  const metrics = await computeProjectMetrics(projectId);
  await cacheProjectMetrics(metrics);
  return metrics;
};

export const cacheProjectMetrics = async (
  metrics: ProjectMetrics,
): Promise<void> => {
  if (!config.redis.enabled) return;
  try {
    await redis.set(
      metricsKey(metrics.projectId),
      JSON.stringify(metrics),
      'EX',
      config.redis.projectMetricsTtlSeconds,
    );
  } catch (error) {
    logger.warn('Project metrics cache write failed', {
      message: (error as Error).message,
    });
  }
};

export const invalidateProjectMetrics = async (
  projectId: string,
): Promise<void> => {
  if (!config.redis.enabled) return;
  try {
    await redis.del(metricsKey(projectId));
  } catch (error) {
    logger.warn('Project metrics cache invalidation failed', {
      message: (error as Error).message,
    });
  }
};
```

`src/jobs/metrics.job.ts`:
```ts
import { config } from '../config/env';
import { getQueue, QUEUE_NAMES } from '../lib/queue';
import { logger } from '../shared/utils/logger/logger';

export interface ProjectMetricsJob {
  projectId: string;
}

export const enqueueProjectMetrics = async (
  projectId: string,
): Promise<void> => {
  if (!config.queue.enabled) return;
  try {
    await getQueue(QUEUE_NAMES.projectMetrics).add(
      'recalculate',
      { projectId } satisfies ProjectMetricsJob,
      { jobId: `metrics:${projectId}` },
    );
  } catch (error) {
    logger.warn('Failed to enqueue project metrics', {
      message: (error as Error).message,
      projectId,
    });
  }
};
```

`src/jobs/metrics.worker.ts`:
```ts
import { Job, Worker } from 'bullmq';
import { config } from '../config/env';
import { createBullConnection } from '../lib/redis';
import { QUEUE_NAMES } from '../lib/queue';
import {
  cacheProjectMetrics,
  computeProjectMetrics,
} from '../modules/project/project.metrics';
import { ProjectMetricsJob } from './metrics.job';

export const processMetricsJob = async (job: Job): Promise<void> => {
  const { projectId } = job.data as ProjectMetricsJob;
  const metrics = await computeProjectMetrics(projectId);
  await cacheProjectMetrics(metrics);
};

export const createMetricsWorker = (): Worker =>
  new Worker(QUEUE_NAMES.projectMetrics, processMetricsJob, {
    connection: createBullConnection(),
    concurrency: config.queue.concurrency,
  });
```

Project service/controller/routes:
- `getProjectProgressMetrics(projectId, userId)` in `project.service.ts` verifies
  membership via `organizationRepository.getUserRole`, then returns
  `projectMetrics.getProjectMetrics(projectId)` from the metrics module.
- Controller `getProjectMetrics` calls the service.
- `GET /projects/:id/metrics` with `resolveProjectTenant` (add it to
  `projectRoutes`).
- Response: `{ projectId, total, counts, completionRate, updatedAt }`.

Task service:
- After `createTask`, `updateTask`, and `deleteTask` succeed, call
  `await invalidateProjectMetrics(projectId)` and
  `await enqueueProjectMetrics(projectId)` (best-effort).
- For `updateTask`, use `task.projectId`; for `deleteTask`, use
  `task.projectId`; for `createTask`, use `projectId`.

`src/worker.ts`: add `createMetricsWorker()` to `workers`.

`src/__tests__/integration/project-metrics.test.ts`:
- Create a project + tasks with statuses directly via Prisma.
- `computeProjectMetrics` returns correct counts, total, and completion rate.
- `getProjectMetrics` caches: spy on `computeProjectMetrics`? Prefer asserting
  `redis.get` returns the cached JSON on the second call when Redis is enabled.
- `invalidateProjectMetrics` removes the key.
- `processMetricsJob` writes the cache key.

### Acceptance
```bash
npx vitest run src/__tests__/integration/project-metrics.test.ts
npm run typecheck
npm run lint
```

### Commit
`feat(metrics): cache project metrics and recalculate them in a worker`

### Prompt
```text
Read docs/plans/completed/phase-3-plan.md and follow ONLY "Slice P3-11".

Read only:
- src/modules/project/project.service.ts
- src/modules/project/project.repository.ts
- src/modules/project/project.routes.ts
- src/modules/task/task.service.ts
- src/lib/queue.ts

Create/modify only:
- src/modules/project/project.metrics.ts
- src/jobs/metrics.job.ts
- src/jobs/metrics.worker.ts
- src/modules/project/project.service.ts
- src/modules/project/project.controller.ts
- src/modules/project/project.routes.ts
- src/modules/task/task.service.ts
- src/worker.ts
- src/__tests__/integration/project-metrics.test.ts

Acceptance: npx vitest run src/__tests__/integration/project-metrics.test.ts && npm run typecheck && npm run lint
Commit: feat(metrics): cache project metrics and recalculate them in a worker
```

---

## Slice P3-12 — Docs, OpenAPI, worker deployment, DoD

### Goal
Document the operational layer, publish the new contract, and make the worker
deployable.

### Read only
- `docs/system-design.md` (architecture, permission matrix, roadmap sections)
- `docs/plans/completed/phase-3-plan.md`
- `src/docs/openapi.ts` (grep the organization/project/task sections; do not
  read the whole file)
- `.env.example`
- `docker-compose.yml`

### Create/modify
- `docs/system-design.md`
- `docs/operations.md` (new)
- `docs/plans/completed/phase-3-plan.md` (tick the DoD boxes)
- `src/docs/openapi.ts`
- `docs/openapi.json` (generated)
- `Dockerfile` (new, if missing)
- `docker-compose.yml`
- `.env.example`

### Contract

`docs/operations.md` must cover:
- required services (Postgres, Redis) and `npm run dev` / `npm run worker`;
- environment variables and safe defaults;
- `/health/live` vs `/health/ready` semantics;
- membership cache TTL, invalidation points, and the Redis-down fallback;
- queue names (`emails`, `webhooks`, `project-metrics`), retry/backoff, and
  where failures are logged;
- webhook signature verification example (headers + HMAC formula);
- how to inspect deliveries (`webhook_deliveries` table) and rotate a secret;
- local troubleshooting (`docker compose logs redis`, `redis-cli ping`).

`docker-compose.yml` — add a `worker` service:
```yaml
  worker:
    build: .
    container_name: taskflow-worker
    env_file:
      - .env
    depends_on:
      - postgres
      - redis
    command: npm run worker
```

`Dockerfile` (minimal, Node 22):
```dockerfile
FROM node:22-alpine
WORKDIR /usr/src/app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npx prisma generate && npm run build
CMD ["node", "dist/server.js"]
```

OpenAPI additions:
- `WebhookEndpoint`, `CreateWebhook`, `UpdateWebhook`, `WebhookDelivery`,
  `ProjectMetrics` schemas;
- `/organizations/{organizationId}/webhooks` (GET/POST);
- `/organizations/{organizationId}/webhooks/{id}` (PATCH/DELETE);
- `/organizations/{organizationId}/webhooks/{id}/rotate-secret` (POST);
- `/projects/{id}/metrics` (GET).

Document:
- secrets are returned only on create/rotate;
- `task.done` is the only event;
- signature headers and HMAC formula;
- metrics are cached for `REDIS_PROJECT_METRICS_TTL_SECONDS` and recalculated
  asynchronously.

`docs/system-design.md`:
- Add Redis, BullMQ, and the worker to the architecture/component sections.
- Add `webhook:manage` to the permission matrix.
- Replace the stale roadmap with the actual phases: Phase 1 hardening, Phase 2
  Comments + Labels, Phase 3 Redis + BullMQ, then future features.

Run `npm run openapi:generate` to refresh `docs/openapi.json`.

### Acceptance
```bash
npm run openapi:generate
npm run typecheck
npm run lint
npm test
npm run build
```

### Commit
`docs(ops): document Redis, workers, webhooks, and metrics`

### Prompt
```text
Read docs/plans/completed/phase-3-plan.md and follow ONLY "Slice P3-12".

Read only:
- docs/system-design.md (architecture, permission matrix, roadmap only)
- docs/plans/completed/phase-3-plan.md
- src/docs/openapi.ts (grep the organization/project/task sections; do not read it all)
- .env.example
- docker-compose.yml

Create/modify only:
- docs/system-design.md
- docs/operations.md
- docs/plans/completed/phase-3-plan.md
- src/docs/openapi.ts
- docs/openapi.json
- Dockerfile
- docker-compose.yml
- .env.example

Acceptance: npm run openapi:generate && npm run typecheck && npm run lint && npm test && npm run build
Commit: docs(ops): document Redis, workers, webhooks, and metrics
```

---

## Definition of done for Phase 3

- [x] `docker compose up -d postgres redis` starts both services; CI has a
      Redis service.
- [x] `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` pass.
- [x] `GET /health/ready` reports database + Redis; returns `503` when either
      is down (Redis only when enabled).
- [x] Membership cache: hit path, invalidation on invite/role change/remove/org
      delete, no negative caching, Postgres fallback on Redis failure.
- [x] Invite email is enqueued and consumed by `npm run worker`; console
      transport logs the message; retries/backoff configured.
- [x] Webhook endpoints: CRUD, one-time secrets, secret rotation, RBAC,
      cross-tenant `404`, audit rows.
- [x] `task.done` transition enqueues a signed webhook; deliveries are logged
      with status/attempts; failed deliveries retry.
- [x] Project metrics are cached and recalculated by a worker; the endpoint
      returns task counts by status (`total`, `counts`, `completionRate`),
      distinct from the organization-level stats endpoint.
- [x] `docs/operations.md` documents local run, env vars, queues, signatures,
      and troubleshooting.
- [x] OpenAPI contract and `docs/system-design.md` updated.
- [x] Merged to `main` through a PR with green CI.

## Default decisions

- Cache only positive memberships; TTL 60s; invalidate on every mutation.
- Redis/queue failures fall back to Postgres / skip enqueue; never fail open.
- One `Mailer` interface; console transport in Phase 3.
- Webhook events: `task.done` only. Signature:
  `sha256=HMAC_SHA256(secret, "${timestamp}.${body}")`.
- Webhook secrets are returned only on create and rotate.
- Webhook delivery is best-effort after commit; delivery rows are the audit
  trail. A transactional outbox is a future item.
- Project metrics are Redis-cached with a 300s TTL and recomputed
  asynchronously on task changes.
- The worker is a separate process (`npm run worker`), never started by the API.
