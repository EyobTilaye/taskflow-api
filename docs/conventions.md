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

## Logging & correlation

- Logs are JSON to stdout in production and human-readable in development. Each
  HTTP request produces exactly one access-log line with `method`, `path`,
  `status`, `durationMs`, `ip`, `requestId`, and (when resolved) `userId` and
  `organizationId`. Tests do not emit access logs.
- Log levels are controlled by `LOG_LEVEL`; production defaults to `info` and
  other environments default to `debug`.
- Correlation data lives in `AsyncLocalStorage` (`src/shared/observability/`):
  `requestId` is set by the request-id middleware, `userId` by auth, and
  `organizationId` by the tenant middleware. Business services log without
  passing request data explicitly.
- Always log identifiers as metadata fields, not interpolated into the message
  string, so entries stay queryable.
- Never log secrets. The logger redacts `password`, `token`, `authorization`,
  `tokenHash`, `refreshToken`, and `accessToken` case-insensitively, including
  nested metadata. Do not log request bodies or headers wholesale.
- `AsyncLocalStorage` is per-process. A worker queue payload must carry
  `getContext()` and restore it with `runWithContext`, adding `jobId` and
  `attempt`; if no request context exists, use `job:${job.id}` as the
  `requestId` fallback.
