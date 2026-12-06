# Documentation Conventions

These rules apply to every file under `docs/`. Agents must follow them in every
session (see `AGENTS.md`).

## Naming

- All files under `docs/` are **kebab-case**: `system-design.md`, not
  `system_design.md`.
- One topic per file. No date prefixes.

## Index

- [`README.md`](README.md) is the table of contents.
- Any add, move, rename, or removal of a doc MUST update the index in the same
  change.

## Sources of truth (docs are derived)

- **Schema:** `prisma/schema.prisma` is canonical. `database-design.md`
  summarises it and says so.
- **API:** `src/docs/openapi.ts` is canonical. `docs/openapi.json` is generated;
  CI fails if it drifts from the source.
- **Current work:** `docs/plans/active/`.

## Plans

- `plans/active/` — current, authoritative plans. Prompts may reference these
  paths.
- `plans/completed/` — historical record. Do not treat as current requirements.
- Move a plan to `completed/` when its phase is merged.

## Lifecycle

- Update or archive docs in the same change that makes them stale.
- Never leave "Status: Design Phase"-style claims that contradict the code.
- When a doc disagrees with the code, the code wins — then fix the doc.

## Generated files

- Do not hand-edit `docs/openapi.json`. Run `npm run openapi:generate`.
