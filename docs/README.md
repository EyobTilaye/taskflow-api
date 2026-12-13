# TaskFlow Documentation

Start here. Full documentation rules are in [conventions.md](conventions.md);
agent instructions are in [../AGENTS.md](../AGENTS.md).

## Reference

| Doc | Purpose |
| --- | --- |
| [product-requirements.md](product-requirements.md) | Product scope, users, features |
| [system-design.md](system-design.md) | Architecture and design decisions |
| [database-design.md](database-design.md) | Data model (derived; canonical is `prisma/schema.prisma`) |
| [decisions.md](decisions.md) | Decision log (trade-offs and why) |
| [conventions.md](conventions.md) | Documentation naming and source-of-truth rules |
| [local-development.md](local-development.md) | Setup, env vars, testing, tooling gotchas |
| [operations.md](operations.md) | Redis, queues, workers, webhooks, metrics, health |
| [implementation-playbook.md](implementation-playbook.md) | One-slice-per-session workflow |
| [openapi.json](openapi.json) | Generated API contract (do not hand-edit) |
| [plans/](plans/README.md) | Active and completed implementation plans |

## Sources of truth

- Database schema: [`prisma/schema.prisma`](../prisma/schema.prisma)
- API contract: [`src/docs/openapi.ts`](../src/docs/openapi.ts) → generated
  [openapi.json](openapi.json)
- Current work: [plans/active/](plans/active/)
