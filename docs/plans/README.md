# Implementation Plans

Plans are split by lifecycle:

- [`active/`](active/) — authoritative plans for in-progress phases. These are
  the source of truth for the current slice.
- [`completed/`](completed/) — historical plans, kept for context. Do **not**
  treat them as current requirements.

Work one slice per session using [../implementation-playbook.md](../implementation-playbook.md).

## Current state

| Phase | Status | Plan |
| --- | --- | --- |
| 1 — Multi-tenant isolation, RBAC, OCC, audit | Complete | [completed/phase-1-plan.md](completed/phase-1-plan.md) |
| API hardening | Complete | [completed/api-hardening-plan.md](completed/api-hardening-plan.md) |
| 2 — Comments, labels & collaboration | Complete | [completed/phase-2-plan.md](completed/phase-2-plan.md) |
| 3 — Redis, BullMQ & background workers | Complete | [completed/phase-3-plan.md](completed/phase-3-plan.md) |

There is no active phase right now. The next phase starts from a new plan in
`active/`; use the completed plans for historical context only.
