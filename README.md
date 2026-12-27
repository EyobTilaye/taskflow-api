# TaskFlow API

Multi-tenant project-management backend: organizations, projects, tasks,
comments, RBAC, an append-only audit log, and optimistic concurrency.

## Stack

Node.js 22 · TypeScript · Express 5 · Prisma 7 (pg driver adapter) · PostgreSQL 17
· Zod · Vitest · Winston

## Quickstart

```bash
docker compose up -d postgres redis
cp .env.example .env          # then set the JWT secrets
npm install
npx prisma migrate deploy
npm run dev                   # http://localhost:4000
```

Docker Compose runs Postgres on host port `55432` (port 5432 is often taken by
a system PostgreSQL) and Redis on `6379`. The API itself runs on the host, so
`DATABASE_URL` uses `localhost:55432`. See
[docs/local-development.md](docs/local-development.md) for details.

## Scripts

| Script                     | Purpose                                         |
| -------------------------- | ----------------------------------------------- |
| `npm run dev`              | Start with hot reload (`tsx watch`)             |
| `npm run build`            | Compile to `dist/`                              |
| `npm start`                | Run the compiled server                         |
| `npm run worker`           | Start the BullMQ worker (`tsx src/worker.ts`)   |
| `npm run worker:start`     | Run the compiled worker (`node dist/worker.js`) |
| `npm run typecheck`        | `tsc --noEmit`                                  |
| `npm test`                 | Run the Vitest suite                            |
| `npm run lint`             | ESLint                                          |
| `npm run format`           | Prettier write                                  |
| `npm run benchmark`        | Run the HTTP load benchmark (throughput + p95)  |
| `npm run openapi:generate` | Regenerate `docs/openapi.json`                  |
| `npm run smoke`            | Run the post-deploy smoke test flow             |

## Tenant isolation

Every organization-scoped route resolves the caller's membership before
touching data, using `src/shared/middleware/tenant.ts`
(`requireOrgMembership`, `resolveProjectTenant`, `resolveTaskTenant`,
`resolveCommentTenant`, `resolveLabelTenant`). The tenant is derived from the
JWT user plus the resource's organization in the database, never from a
client-supplied organization id. Foreign and unknown ids both return `404`, so
the API does not reveal that another tenant's resource exists; permission
checks then run through `PERMISSIONS` + `can()`.

`src/__tests__/integration/cross-tenant.test.ts` covers 50 cross-tenant endpoint
probes across organizations, projects (including metrics), tasks, comments,
labels, activity, and webhooks — covering read/write routes, both directions
between two tenants, foreign ids scoped under the caller's own organization,
and cross-organization label attachment.

```bash
npx vitest run src/__tests__/integration/cross-tenant.test.ts
```

To verify the tests are meaningful ("without" the protection), temporarily
bypass the membership denial in `tenant.ts` on a scratch branch and rerun the
same test file: the foreign-resource probes should fail instead of returning
`404`. Revert before committing.

## Performance verification

`scripts/benchmark.ts` (run with `npm run benchmark`) provisions a fresh tenant,
project, and N tasks through the API, then measures closed-loop throughput and
p50/p95/p99 latency on read endpoints. Compare the same fixture with Redis
caching disabled vs enabled:

```bash
# Build once, then start the API without cache:
npm run build
PORT=4000 NODE_ENV=production LOG_LEVEL=error REDIS_ENABLED=false QUEUE_ENABLED=false \
  RATE_LIMIT_REGISTER_MAX=1000 RATE_LIMIT_LOGIN_MAX=1000 RATE_LIMIT_WRITE_MAX=100000 \
  node dist/server.js

# In another terminal:
BENCH_BASE_URL=http://localhost:4000 npx tsx scripts/benchmark.ts \
  --tasks 1000 --concurrency 50 --duration 10 --warmup 3

# Repeat with REDIS_ENABLED=true.
```

Measured locally on Postgres 17 + Redis 7 (Node 22, production build, 1000
tasks, 50 concurrent connections, 10s run after 3s warmup; median of 3 runs,
0 errors). Numbers are machine-specific — rerun the commands above on your own
environment.

| Endpoint                                             | `REDIS_ENABLED=false`    | `REDIS_ENABLED=true`     | Change                                       |
| ---------------------------------------------------- | ------------------------ | ------------------------ | -------------------------------------------- |
| `GET /api/v1/organizations/:orgId/projects?limit=10` | 98.4 req/s · p95 560 ms  | 98.4 req/s · p95 656 ms  | flat (service re-checks membership directly) |
| `GET /api/v1/organizations/:orgId/labels?limit=10`   | 234.9 req/s · p95 241 ms | 270.1 req/s · p95 211 ms | **+15.0%** req/s · **-12.3%** p95            |
| `GET /api/v1/projects/:projectId/metrics`            | 69.2 req/s · p95 773 ms  | 107.8 req/s · p95 519 ms | **+55.8%** req/s · **-32.8%** p95            |

The membership cache and project-metrics cache are the optimizations being
toggled; the projects-list endpoint stays flat because its service path still
queries membership directly rather than through the cache.

## Documentation

Start at [docs/README.md](docs/README.md). Documentation rules live in
[docs/conventions.md](docs/conventions.md); agent instructions in
[AGENTS.md](AGENTS.md). Production deployment manifests and migration policy
live in [docs/production-deployment.md](docs/production-deployment.md).

## Sources of truth

- Database schema: [`prisma/schema.prisma`](prisma/schema.prisma)
- API contract: [`src/docs/openapi.ts`](src/docs/openapi.ts) → generated
  `docs/openapi.json`
- Active implementation plans: [`docs/plans/active/`](docs/plans/active/)
