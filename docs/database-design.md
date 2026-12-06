# Database Design

> **Derived document.** `prisma/schema.prisma` is the canonical source of truth
> for the data model. This file explains the design and the reasoning; if the
> two disagree, `schema.prisma` wins.

## Overview

TaskFlow is a **multi-tenant** project management platform.

A single user can belong to multiple organizations, and each organization owns its own projects, tasks, members, and activity logs.

---

# Core Design Principles

- Multi-tenant architecture
- Normalized relational database
- Explicit relationships
- Soft deletes where appropriate
- UUID primary keys
- Auditability through activity logs

---

# Entities

## User

Represents a person who can log into the system.

### Responsibilities

- Authentication
- Personal profile
- Membership in one or more organizations

---

## RefreshToken

Stores the server-side state required to rotate and revoke refresh tokens.

Stores:

- SHA-256 hash of the raw token (never the token itself)
- User
- Family id (all rotations from one login share it)
- Expiry and revocation timestamp
- `replacedBy` (the token that rotation issued)

Every refresh rotates the token; replaying a revoked token revokes the family.
Password changes revoke every token for the user.

---

## IdempotencyKey

Stores replayable responses for POST creates carrying an `Idempotency-Key`.

Stores:

- Owner user + client key (unique together)
- Method and path of the original request
- Hash of the request payload
- Status code and JSON response body
- Expiry (short TTL, default 24h)

---

## Organization

Represents a company, team, or workspace.

Every project belongs to exactly one organization.

---

## Membership

Represents the relationship between a User and an Organization.

A user can belong to multiple organizations.

Stores:

- Role
- Join date

---

## Project

Represents a collection of tasks.

Every project belongs to one organization.

Stores:

- Name and tenant-scoped key
- Status and schedule
- Flexible settings (JSON, defaults to `{}`)
- Creator (`createdBy`, nullable for legacy rows)

A project key is unique among *active* projects in its organization, enforced
by a partial unique index (`(organizationId, key) WHERE "deletedAt" IS NULL`),
not only by application logic. Archiving a project releases its key.

---

## Task

Represents a unit of work inside a project.

A task stores:

- Creator
- Assignee
- Status
- Priority
- Due date
- Version (`version`, starts at 1) for optimistic concurrency: updates must
  send the version they read, and stale writes are rejected with `409`.

Tasks belong to exactly one project.

---

## Comment

Discussion attached to a task.

Each comment has:

- Author
- Content
- Timestamp

---

## Label

Labels categorize tasks.

Examples:

- Backend
- Frontend
- Bug
- Feature
- Documentation
- Urgent

A label can belong to many tasks.

A task can have many labels.

---

## ActivityLog

Stores important actions performed in the system.

Examples:

- Task created
- Task assigned
- Project archived
- Member invited

Provides audit history.

---

# Relationships

User
→ has many Memberships

Organization
→ has many Memberships

Organization
→ has many Projects

Project
→ has many Tasks

Task
→ has many Comments

Task
→ has many Labels

Label
→ belongs to many Tasks

User
→ creates many Tasks

User
→ can be assigned many Tasks

User
→ writes many Comments

Organization
→ has many Activity Logs

---

# Enums

## MembershipRole

- OWNER
- ADMIN
- MANAGER
- MEMBER
- GUEST

---

## TaskStatus

- TODO
- IN_PROGRESS
- IN_REVIEW
- DONE
- CANCELLED

---

## TaskPriority

- LOW
- MEDIUM
- HIGH
- URGENT

---

## ProjectStatus

- ACTIVE
- COMPLETED
- ARCHIVED

---

# Index Strategy

## User

Unique:

- email

---

## Membership

Composite Unique:

- (userId, organizationId)

---

## Project

Indexes:

- organizationId
- status

Unique (partial — only live rows):

- (organizationId, key) WHERE `deletedAt IS NULL`

---

## RefreshToken

Indexes:

- userId
- familyId
- expiresAt

Unique:

- tokenHash

---

## IdempotencyKey

Indexes:

- expiresAt

Unique:

- (userId, key)

---

## Task

Indexes:

- projectId
- assigneeId
- creatorId
- status
- priority
- dueDate

---

## ActivityLog

Immutable audit trail. One row per meaningful change, written in the same
transaction as the mutation it records.

Stores:

- Organization (tenant scope)
- Actor (who did it)
- Entity type + id (`task` | `project` | `membership`)
- Action (e.g. `task.status_changed`)
- Metadata (JSON: `{ from, to }` and similar)
- Timestamp

No `updatedAt`, no `deletedAt`. Never updated or deleted by the application.

Indexes:

- (organizationId, createdAt)
- (entityType, entityId)

---

# Deletion Strategy

## Soft Delete

- Task
- Project
- Comment

Reason:

Users should be able to recover accidentally deleted data.

---

## Hard Delete

- Label (if unused)
- ActivityLog (never deleted under normal operation)

---

# Future Entities

Not part of Version 1.

- Attachments
- Notifications
- Calendar Events
- AI Assistant
- Time Tracking