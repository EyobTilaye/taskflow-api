# TaskFlow API

Multi-tenant project-management backend: organizations, projects, tasks,
comments, RBAC, an append-only audit log, and optimistic concurrency.

## Stack

Node.js 22 · TypeScript · Express 5 · Prisma 7 (pg driver adapter) · PostgreSQL 17
· Zod · Vitest · Winston

## Quickstart

```bash
docker compose up -d postgres
cp .env.example .env          # then set the JWT secrets
npm install
npx prisma migrate deploy
npm run dev                   # http://localhost:4000
```

Using the Docker `postgres` service, `DATABASE_URL` should point at host
`postgres`; for a local install use `localhost`. See
[docs/local-development.md](docs/local-development.md) for details.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Start with hot reload (`tsx watch`) |
| `npm run build` | Compile to `dist/` |
| `npm start` | Run the compiled server |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Run the Vitest suite |
| `npm run lint` | ESLint |
| `npm run format` | Prettier write |
| `npm run openapi:generate` | Regenerate `docs/openapi.json` |

## Documentation

Start at [docs/README.md](docs/README.md). Documentation rules live in
[docs/conventions.md](docs/conventions.md); agent instructions in
[AGENTS.md](AGENTS.md).

## Sources of truth

- Database schema: [`prisma/schema.prisma`](prisma/schema.prisma)
- API contract: [`src/docs/openapi.ts`](src/docs/openapi.ts) → generated
  `docs/openapi.json`
- Active implementation plans: [`docs/plans/active/`](docs/plans/active/)
