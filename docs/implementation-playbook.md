# Implementation Playbook — small-context models

This repo is implemented **one slice per session**. Each slice is sized to fit a
small context window (free/small models). The plan files are the source of
truth:

- `docs/plans/completed/phase-2-plan.md` — Comments + Labels
- `docs/plans/completed/phase-3-plan.md` — Redis + BullMQ

## Non-negotiable rules

1. **One slice per session.** Start a fresh session for the next slice.
2. Paste the slice's **Prompt** block. Do **not** ask a model to "read the repo".
3. The model may read **only** the files under **Read only** (≤5 files).
   If it needs more, add one file at a time — never the whole tree.
4. Change **only** the files under **Create/modify**. No drive-by refactors.
5. Run the **Acceptance** commands before committing.
6. Commit with the suggested message, then check `git diff --stat`.
7. If a transcript gets long inside a slice, `/compact`; never rely on
   compaction for exact contracts — the plan file is authoritative.
8. If a model gets stuck, shrink the slice: implement one file, run typecheck,
   continue.

## Prompt template

```text
Read docs/phase-N-plan.md and follow ONLY "Slice ...".

Read only these files:
- <file 1>
- <file 2>

Create/modify only:
- <file 3>

Do not explore node_modules, dist, or unrelated modules.
Do not change unrelated code. If a listed file is missing, stop and ask.

Acceptance: run <commands>.
Commit message: <message>.
```

## Slice completion checklist

- [ ] Acceptance commands pass
- [ ] `git diff --stat` only touches the listed files
- [ ] Commit created
- [ ] Next slice started in a fresh session

## Useful commands

```bash
npm run typecheck
npm run lint
npx vitest run <test-file>
npm run build
git status --short
git diff --stat
```

## Prerequisites (both phases)

- Phase 2 starts **after PR #1 (`feature/api-hardening`) is merged**.
- Phase 3 starts **after Phase 2 is merged**.
- Always branch from an up-to-date `main`:
  ```bash
  git checkout main
  git pull origin main
  git checkout -b feature/<name>
  ```
- Integration tests need a test database (`taskflow_test`). See
  `src/__tests__/setup.ts` for the one-time setup.
