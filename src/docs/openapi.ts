/**
 * P3-4: hand-maintained OpenAPI 3.1 contract.
 *
 * This is the source of truth served at `GET /api/v1/docs`. Regenerate the
 * committed `docs/openapi.json` with `npm run openapi:generate` after editing.
 * Paths are relative to the `servers[0].url` (`/api/v1`).
 */

type JsonObject = Record<string, unknown>;

const jsonBody = (schema: string, required = true): JsonObject => ({
  required,
  content: {
    'application/json': {
      schema: { $ref: `#/components/schemas/${schema}` },
    },
  },
});

const success = (dataSchema?: JsonObject): JsonObject => ({
  description: 'Success',
  content: {
    'application/json': {
      schema: {
        type: 'object',
        required: ['success', 'message', 'data', 'timestamp'],
        properties: {
          success: { type: 'boolean', const: true },
          message: { type: 'string' },
          data: dataSchema ?? {},
          timestamp: { type: 'string', format: 'date-time' },
        },
      },
    },
  },
});

const dataRef = (schema: string): JsonObject => ({ $ref: `#/components/schemas/${schema}` });

const paginated = (schema: string): JsonObject => ({
  type: 'object',
  required: ['items', 'pagination'],
  properties: {
    items: { type: 'array', items: dataRef(schema) },
    pagination: dataRef('Pagination'),
  },
});

const secured: JsonObject = { security: [{ bearerAuth: [] }] };

const idParam = (name: string): JsonObject => ({
  name,
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
});

const idempotencyHeader: JsonObject = {
  name: 'Idempotency-Key',
  in: 'header',
  required: false,
  description: 'Repeating the same key + payload replays the original create response.',
  schema: { type: 'string', maxLength: 255 },
};

export const openapiDocument = {
  openapi: '3.1.0',
  info: {
    title: 'TaskFlow API',
    version: '1.0.0',
    description:
      'Multi-tenant project management API. All resource routes live under /api/v1. ' +
      'Errors use a machine-readable `code`; refresh tokens rotate on every use.',
  },
  servers: [{ url: '/api/v1' }],
  tags: [
    { name: 'Health' },
    { name: 'Auth' },
    { name: 'Users' },
    { name: 'Organizations' },
    { name: 'Projects' },
    { name: 'Tasks' },
    { name: 'Comments' },
    { name: 'Labels' },
    { name: 'Webhooks' },
    { name: 'Activity' },
    { name: 'Docs' },
  ],
  paths: {
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'Liveness/readiness probe (raw body, no envelope)',
        responses: { '200': { description: 'Service is up' } },
      },
    },
    '/docs': {
      get: {
        tags: ['Docs'],
        summary: 'This OpenAPI document',
        responses: { '200': { description: 'OpenAPI 3.1 JSON' } },
      },
    },
    '/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Create an account (does not issue tokens)',
        requestBody: jsonBody('RegisterRequest'),
        responses: {
          '201': success(dataRef('User')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '409': { $ref: '#/components/responses/Conflict' },
          '429': { $ref: '#/components/responses/RateLimited' },
        },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Exchange credentials for an access + refresh token pair',
        requestBody: jsonBody('LoginRequest'),
        responses: {
          '200': success(dataRef('LoginResponse')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '429': { $ref: '#/components/responses/RateLimited' },
        },
      },
    },
    '/auth/refresh': {
      post: {
        tags: ['Auth'],
        summary: 'Rotate the refresh token and issue a new token pair',
        description:
          'Accepts `refreshToken` in the body (mobile/API) or the HttpOnly ' +
          '`tf_refresh_token` cookie (browser). The presented token is revoked.',
        requestBody: jsonBody('RefreshRequest', false),
        responses: {
          '200': success(dataRef('AuthTokens')),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '429': { $ref: '#/components/responses/RateLimited' },
        },
      },
    },
    '/auth/logout': {
      post: {
        tags: ['Auth'],
        summary: 'Revoke the presented refresh token and clear the cookie',
        ...secured,
        requestBody: jsonBody('RefreshRequest', false),
        responses: {
          '200': success(),
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Identity of the authenticated caller',
        ...secured,
        responses: {
          '200': success(dataRef('User')),
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
    },
    '/auth/change-password': {
      post: {
        tags: ['Auth'],
        summary: 'Change password and revoke every refresh token for the user',
        ...secured,
        requestBody: jsonBody('ChangePasswordRequest'),
        responses: {
          '200': success(),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
    },
    '/auth/verify-email/request': {
      post: {
        tags: ['Auth'],
        summary: 'Request (or resend) an email verification link',
        description:
          'Always returns the same generic response so callers cannot probe ' +
          'which addresses belong to unverified accounts.',
        requestBody: jsonBody('VerifyEmailRequest'),
        responses: {
          '200': success(),
          '400': { $ref: '#/components/responses/ValidationError' },
          '429': { $ref: '#/components/responses/RateLimited' },
        },
      },
    },
    '/auth/verify-email/confirm': {
      post: {
        tags: ['Auth'],
        summary: 'Consume a single-use verification token and verify the email',
        requestBody: jsonBody('VerifyEmailConfirmRequest'),
        responses: {
          '200': success(),
          '400': { $ref: '#/components/responses/ValidationError' },
          '429': { $ref: '#/components/responses/RateLimited' },
        },
      },
    },
    '/auth/forgot-password': {
      post: {
        tags: ['Auth'],
        summary: 'Request a password reset link',
        description:
          'Always returns the same generic response so callers cannot probe ' +
          'which addresses have accounts.',
        requestBody: jsonBody('ForgotPasswordRequest'),
        responses: {
          '200': success(),
          '400': { $ref: '#/components/responses/ValidationError' },
          '429': { $ref: '#/components/responses/RateLimited' },
        },
      },
    },
    '/auth/reset-password': {
      post: {
        tags: ['Auth'],
        summary: 'Reset the password with a single-use token and revoke all sessions',
        requestBody: jsonBody('ResetPasswordRequest'),
        responses: {
          '200': success(),
          '400': { $ref: '#/components/responses/ValidationError' },
          '429': { $ref: '#/components/responses/RateLimited' },
        },
      },
    },
    '/users/me': {
      get: {
        tags: ['Users'],
        summary: 'Read the caller profile',
        ...secured,
        responses: {
          '200': success(dataRef('User')),
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
      patch: {
        tags: ['Users'],
        summary: 'Update the caller profile',
        ...secured,
        requestBody: jsonBody('UpdateProfileRequest'),
        responses: {
          '200': success(dataRef('User')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
      delete: {
        tags: ['Users'],
        summary: 'Delete the caller account',
        ...secured,
        responses: {
          '204': { description: 'Deleted' },
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
    },
    '/users/me/avatar': {
      patch: {
        tags: ['Users'],
        summary: 'Update only the caller avatar',
        ...secured,
        requestBody: jsonBody('UpdateAvatarRequest'),
        responses: {
          '200': success(dataRef('User')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
    },
    '/organizations': {
      get: {
        tags: ['Organizations'],
        summary: 'List organizations the caller belongs to',
        ...secured,
        responses: {
          '200': success({ type: 'array', items: dataRef('Organization') }),
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
      post: {
        tags: ['Organizations'],
        summary: 'Create an organization',
        ...secured,
        parameters: [idempotencyHeader],
        requestBody: jsonBody('CreateOrganizationRequest'),
        responses: {
          '201': success(dataRef('Organization')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },
    '/organizations/{orgId}': {
      get: {
        tags: ['Organizations'],
        summary: 'Read an organization',
        ...secured,
        parameters: [idParam('orgId')],
        responses: {
          '200': success(dataRef('Organization')),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      put: {
        tags: ['Organizations'],
        summary: 'Update an organization',
        ...secured,
        parameters: [idParam('orgId')],
        requestBody: jsonBody('UpdateOrganizationRequest'),
        responses: {
          '200': success(dataRef('Organization')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      delete: {
        tags: ['Organizations'],
        summary: 'Delete an organization',
        ...secured,
        parameters: [idParam('orgId')],
        responses: {
          '204': { description: 'Deleted' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/organizations/{orgId}/members': {
      get: {
        tags: ['Organizations'],
        summary: 'List organization members',
        ...secured,
        parameters: [idParam('orgId')],
        responses: {
          '200': success({ type: 'array', items: dataRef('Membership') }),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      post: {
        tags: ['Organizations'],
        summary: 'Invite a member by email',
        ...secured,
        parameters: [idParam('orgId')],
        requestBody: jsonBody('InviteMemberRequest'),
        responses: {
          '201': success(dataRef('Membership')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/organizations/{orgId}/members/{userId}/role': {
      put: {
        tags: ['Organizations'],
        summary: 'Change a member role',
        ...secured,
        parameters: [idParam('orgId'), idParam('userId')],
        requestBody: jsonBody('UpdateMemberRoleRequest'),
        responses: {
          '200': success(dataRef('Membership')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/organizations/{orgId}/members/{userId}': {
      delete: {
        tags: ['Organizations'],
        summary: 'Remove a member',
        ...secured,
        parameters: [idParam('orgId'), idParam('userId')],
        responses: {
          '204': { description: 'Removed' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/organizations/{orgId}/role': {
      get: {
        tags: ['Organizations'],
        summary: 'Caller role in the organization',
        ...secured,
        parameters: [idParam('orgId')],
        responses: {
          '200': success({
            type: 'object',
            properties: { role: dataRef('MembershipRole') },
          }),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/organizations/{orgId}/projects': {
      get: {
        tags: ['Projects'],
        summary: 'List projects in an organization',
        ...secured,
        parameters: [
          idParam('orgId'),
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 10 } },
          { name: 'status', in: 'query', schema: dataRef('ProjectStatus') },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'sort', in: 'query', schema: { type: 'string' } },
          { name: 'order', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'] } },
        ],
        responses: {
          '200': success(paginated('Project')),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      post: {
        tags: ['Projects'],
        summary: 'Create a project in an organization',
        ...secured,
        parameters: [idParam('orgId'), idempotencyHeader],
        requestBody: jsonBody('CreateProjectRequest'),
        responses: {
          '201': success(dataRef('Project')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },
    '/organizations/{orgId}/projects/stats': {
      get: {
        tags: ['Projects'],
        summary: 'Project counts by status',
        ...secured,
        parameters: [idParam('orgId')],
        responses: {
          '200': success({
            type: 'object',
            properties: {
              total: { type: 'integer' },
              active: { type: 'integer' },
              completed: { type: 'integer' },
              archived: { type: 'integer' },
            },
          }),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/organizations/{orgId}/activity': {
      get: {
        tags: ['Activity'],
        summary: 'List audit activity for an organization',
        ...secured,
        parameters: [
          idParam('orgId'),
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
          {
            name: 'entityType',
            in: 'query',
            schema: {
              type: 'string',
              enum: ['task', 'project', 'membership', 'comment', 'label', 'webhook'],
            },
          },
          { name: 'entityId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: ['createdAt'] } },
          { name: 'order', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'] } },
        ],
        responses: {
          '200': success(paginated('ActivityLog')),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/projects/{projectId}': {
      get: {
        tags: ['Projects'],
        summary: 'Read a project',
        ...secured,
        parameters: [idParam('projectId')],
        responses: {
          '200': success(dataRef('Project')),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      put: {
        tags: ['Projects'],
        summary: 'Update a project',
        ...secured,
        parameters: [idParam('projectId')],
        requestBody: jsonBody('UpdateProjectRequest'),
        responses: {
          '200': success(dataRef('Project')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      delete: {
        tags: ['Projects'],
        summary: 'Permanently delete a project (not an archive)',
        ...secured,
        parameters: [idParam('projectId')],
        responses: {
          '204': { description: 'Permanently deleted' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/projects/{projectId}/archive': {
      post: {
        tags: ['Projects'],
        summary: 'Archive a project (recoverable soft delete)',
        ...secured,
        parameters: [idParam('projectId')],
        responses: {
          '204': { description: 'Archived' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/projects/{projectId}/restore': {
      post: {
        tags: ['Projects'],
        summary: 'Restore an archived project',
        ...secured,
        parameters: [idParam('projectId')],
        responses: {
          '200': success(dataRef('Project')),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/projects/{projectId}/tasks': {
      get: {
        tags: ['Tasks'],
        summary: 'List tasks in a project',
        ...secured,
        parameters: [
          idParam('projectId'),
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 10 } },
          { name: 'status', in: 'query', schema: dataRef('TaskStatus') },
          { name: 'priority', in: 'query', schema: dataRef('TaskPriority') },
          { name: 'assigneeId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'labelId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'sort', in: 'query', schema: { type: 'string' } },
          { name: 'order', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'] } },
        ],
        responses: {
          '200': success(paginated('Task')),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      post: {
        tags: ['Tasks'],
        summary: 'Create a task in a project',
        ...secured,
        parameters: [idParam('projectId'), idempotencyHeader],
        requestBody: jsonBody('CreateTaskRequest'),
        responses: {
          '201': success(dataRef('Task')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },
    '/tasks/{taskId}': {
      get: {
        tags: ['Tasks'],
        summary: 'Read a task',
        ...secured,
        parameters: [idParam('taskId')],
        responses: {
          '200': success(dataRef('Task')),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      patch: {
        tags: ['Tasks'],
        summary: 'Partially update a task (version required for OCC)',
        ...secured,
        parameters: [idParam('taskId')],
        requestBody: jsonBody('UpdateTaskRequest'),
        responses: {
          '200': success(dataRef('Task')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
      delete: {
        tags: ['Tasks'],
        summary: 'Soft-delete a task',
        ...secured,
        parameters: [idParam('taskId')],
        responses: {
          '204': { description: 'Soft-deleted' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/tasks/{taskId}/comments': {
      get: {
        tags: ['Comments'],
        summary: 'List comments on a task',
        description:
          'Returns live comments only; soft-deleted comments are omitted. ' +
          'Any organization member (including GUEST) may read.',
        ...secured,
        parameters: [
          idParam('taskId'),
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: ['createdAt'] } },
          { name: 'order', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'] } },
        ],
        responses: {
          '200': success(paginated('Comment')),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      post: {
        tags: ['Comments'],
        summary: 'Add a comment to a task',
        description:
          'Requires `comment:create` (MEMBER and above). The comment records its ' +
          'author and is audited as `comment.created` in the same transaction.',
        ...secured,
        parameters: [idParam('taskId'), idempotencyHeader],
        requestBody: jsonBody('CreateCommentRequest'),
        responses: {
          '201': success(dataRef('Comment')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/comments/{commentId}': {
      patch: {
        tags: ['Comments'],
        summary: 'Edit a comment',
        description:
          'Authors may edit their own comments; OWNER and ADMIN may moderate any ' +
          'comment. Audited as `comment.updated`.',
        ...secured,
        parameters: [idParam('commentId')],
        requestBody: jsonBody('UpdateCommentRequest'),
        responses: {
          '200': success(dataRef('Comment')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      delete: {
        tags: ['Comments'],
        summary: 'Soft-delete a comment',
        description:
          'Authors may delete their own comments; OWNER and ADMIN may moderate any ' +
          'comment. Sets `deletedAt` and audits `comment.deleted`; the row is kept.',
        ...secured,
        parameters: [idParam('commentId')],
        responses: {
          '204': { description: 'Soft-deleted' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/organizations/{orgId}/labels': {
      get: {
        tags: ['Labels'],
        summary: 'List labels in an organization',
        description:
          'Lists live labels only. Soft-deleted labels are omitted and their names ' +
          'are released for reuse.',
        ...secured,
        parameters: [
          idParam('orgId'),
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
          { name: 'search', in: 'query', schema: { type: 'string', maxLength: 50 } },
          {
            name: 'sort',
            in: 'query',
            schema: { type: 'string', enum: ['createdAt', 'updatedAt', 'name', 'color'] },
          },
          { name: 'order', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'] } },
        ],
        responses: {
          '200': success(paginated('Label')),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      post: {
        tags: ['Labels'],
        summary: 'Create a label in an organization',
        description:
          'Requires `label:create` (MANAGER and above). Names are unique per ' +
          'organization, case-insensitively, among live labels; a duplicate returns ' +
          '409. Audited as `label.created`.',
        ...secured,
        parameters: [idParam('orgId'), idempotencyHeader],
        requestBody: jsonBody('CreateLabelRequest'),
        responses: {
          '201': success(dataRef('Label')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },
    '/labels/{labelId}': {
      patch: {
        tags: ['Labels'],
        summary: 'Rename or recolor a label',
        description:
          'Requires `label:update` (MANAGER and above). Renaming to another live ' +
          "label's name, case-insensitively, returns 409. Audited as `label.updated`.",
        ...secured,
        parameters: [idParam('labelId')],
        requestBody: jsonBody('UpdateLabelRequest'),
        responses: {
          '200': success(dataRef('Label')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
      delete: {
        tags: ['Labels'],
        summary: 'Soft-delete a label',
        description:
          'Requires `label:delete` (ADMIN and above). The label is hidden from ' +
          'listings and task responses, its links stop mattering, and its name may ' +
          'be reused. Audited as `label.deleted`.',
        ...secured,
        parameters: [idParam('labelId')],
        responses: {
          '204': { description: 'Soft-deleted' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/tasks/{taskId}/labels/{labelId}': {
      post: {
        tags: ['Labels'],
        summary: 'Attach a label to a task',
        description:
          'Requires `label:assign` (MEMBER and above). Idempotent: repeating the ' +
          'call keeps a single link and writes `task.label_added` only when the ' +
          'link is new. The label must belong to the task organization; otherwise ' +
          'the response is 404.',
        ...secured,
        parameters: [idParam('taskId'), idParam('labelId')],
        responses: {
          '200': success({
            type: 'object',
            properties: {
              taskId: { type: 'string', format: 'uuid' },
              labelId: { type: 'string', format: 'uuid' },
            },
          }),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      delete: {
        tags: ['Labels'],
        summary: 'Detach a label from a task',
        description:
          'Requires `label:assign` (MEMBER and above). Idempotent: detaching a ' +
          'link that does not exist succeeds without writing an audit row. ' +
          'Writes `task.label_removed` only when a link was removed.',
        ...secured,
        parameters: [idParam('taskId'), idParam('labelId')],
        responses: {
          '200': success({
            type: 'object',
            properties: {
              taskId: { type: 'string', format: 'uuid' },
              labelId: { type: 'string', format: 'uuid' },
            },
          }),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/organizations/{orgId}/webhooks': {
      get: {
        tags: ['Webhooks'],
        summary: 'List webhook endpoints',
        description:
          'Requires `webhook:manage` (OWNER and ADMIN). Lists live endpoints only; ' +
          'soft-deleted endpoints are omitted and secrets are never returned.',
        ...secured,
        parameters: [
          idParam('orgId'),
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
        ],
        responses: {
          '200': success(paginated('WebhookEndpoint')),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      post: {
        tags: ['Webhooks'],
        summary: 'Create a webhook endpoint',
        description:
          'Requires `webhook:manage` (OWNER and ADMIN). The generated secret is ' +
          'returned exactly once in this response; store it server-side. It is ' +
          'stored encrypted at rest and decrypted only when delivering. The URL ' +
          'must be a public `http(s)` endpoint on port 80/443; loopback, private, ' +
          'link-local, and non-HTTP destinations are rejected. Audited as ' +
          '`webhook.created`.',
        ...secured,
        parameters: [idParam('orgId'), idempotencyHeader],
        requestBody: jsonBody('CreateWebhook'),
        responses: {
          '201': success(dataRef('WebhookEndpoint')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },
    '/organizations/{orgId}/webhooks/{webhookId}': {
      patch: {
        tags: ['Webhooks'],
        summary: 'Update a webhook endpoint',
        description:
          'Requires `webhook:manage` (OWNER and ADMIN). Partial update of `url`, ' +
          '`events`, and/or `active`; at least one field is required. A new `url` ' +
          'must be public `http(s)` on port 80/443. Secrets are not returned and ' +
          'remain encrypted at rest. Audited as `webhook.updated`.',
        ...secured,
        parameters: [idParam('orgId'), idParam('webhookId')],
        requestBody: jsonBody('UpdateWebhook'),
        responses: {
          '200': success(dataRef('WebhookEndpoint')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      delete: {
        tags: ['Webhooks'],
        summary: 'Soft-delete a webhook endpoint',
        description:
          'Requires `webhook:manage` (OWNER and ADMIN). The endpoint stops receiving ' +
          'events and disappears from listings. Audited as `webhook.deleted`.',
        ...secured,
        parameters: [idParam('orgId'), idParam('webhookId')],
        responses: {
          '204': { description: 'Soft-deleted' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/organizations/{orgId}/webhooks/{webhookId}/rotate-secret': {
      post: {
        tags: ['Webhooks'],
        summary: 'Rotate a webhook signing secret',
        description:
          'Requires `webhook:manage` (OWNER and ADMIN). Returns the new secret once; ' +
          'the previous secret stops verifying immediately. Audited as ' +
          '`webhook.secret_rotated`.',
        ...secured,
        parameters: [idParam('orgId'), idParam('webhookId')],
        responses: {
          '200': success({
            type: 'object',
            required: ['id', 'secret'],
            properties: {
              id: { type: 'string', format: 'uuid' },
              secret: { type: 'string' },
            },
          }),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/organizations/{orgId}/webhooks/{webhookId}/deliveries': {
      get: {
        tags: ['Webhooks'],
        summary: 'List webhook delivery history for an endpoint',
        description:
          'Requires `webhook:manage` (OWNER and ADMIN). Returns attempts for this ' +
          'endpoint only, newest first. Secrets are never included. Supports ' +
          'filtering by `status` and `event`.',
        ...secured,
        parameters: [
          idParam('orgId'),
          idParam('webhookId'),
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          {
            name: 'limit',
            in: 'query',
            schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
          },
          {
            name: 'status',
            in: 'query',
            schema: { type: 'string', enum: ['PENDING', 'SUCCESS', 'FAILED'] },
          },
          {
            name: 'event',
            in: 'query',
            schema: { type: 'string', enum: ['task.done'] },
          },
        ],
        responses: {
          '200': success(paginated('WebhookDelivery')),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/projects/{projectId}/metrics': {
      get: {
        tags: ['Projects'],
        summary: 'Read project progress metrics',
        description:
          'Counts live tasks by status. Served from Redis when warm ' +
          '(`REDIS_PROJECT_METRICS_TTL_SECONDS`, default 300s) and recomputed ' +
          'asynchronously after task create/update/delete; a cache miss recomputes ' +
          'synchronously. `completionRate` is DONE / total (0 when there are no ' +
          'tasks).',
        ...secured,
        parameters: [idParam('projectId')],
        responses: {
          '200': success(dataRef('ProjectMetrics')),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
    responses: {
      ValidationError: {
        description: 'Request validation failed',
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
        },
      },
      Unauthorized: {
        description: 'Missing, invalid, or revoked credentials',
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
        },
      },
      Forbidden: {
        description: 'Caller is a member but lacks the required permission',
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
        },
      },
      NotFound: {
        description: 'Missing resource, or a foreign tenant id (indistinguishable)',
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
        },
      },
      Conflict: {
        description: 'Version conflict, duplicate resource, or idempotency-key reuse',
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
        },
      },
      RateLimited: {
        description: 'Too many requests',
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
        },
      },
    },
    schemas: {
      ErrorEnvelope: {
        type: 'object',
        required: ['success', 'code', 'message', 'errors', 'timestamp'],
        properties: {
          success: { type: 'boolean', const: false },
          code: {
            type: 'string',
            enum: [
              'VALIDATION_ERROR',
              'STALE_VERSION',
              'TENANT_FORBIDDEN',
              'NOT_FOUND',
              'CONFLICT',
              'RATE_LIMITED',
              'INTERNAL',
              'UNAUTHORIZED',
            ],
          },
          message: { type: 'string' },
          errors: { type: 'array', items: {} },
          details: { type: 'object', additionalProperties: true },
          timestamp: { type: 'string', format: 'date-time' },
          requestId: { type: 'string' },
        },
      },
      Pagination: {
        type: 'object',
        required: ['page', 'limit', 'total', 'totalPages', 'hasNext', 'hasPrev'],
        properties: {
          page: { type: 'integer' },
          limit: { type: 'integer' },
          total: { type: 'integer' },
          totalPages: { type: 'integer' },
          hasNext: { type: 'boolean' },
          hasPrev: { type: 'boolean' },
        },
      },
      MembershipRole: {
        type: 'string',
        enum: ['OWNER', 'ADMIN', 'MANAGER', 'MEMBER', 'GUEST'],
      },
      AssignableRole: {
        type: 'string',
        enum: ['ADMIN', 'MANAGER', 'MEMBER', 'GUEST'],
      },
      ProjectStatus: {
        type: 'string',
        enum: ['ACTIVE', 'COMPLETED', 'ARCHIVED'],
      },
      TaskStatus: {
        type: 'string',
        enum: ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE', 'CANCELLED'],
      },
      TaskPriority: {
        type: 'string',
        enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'],
      },
      User: {
        type: 'object',
        required: ['id', 'name', 'email', 'isVerified', 'createdAt', 'updatedAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          email: { type: 'string', format: 'email' },
          avatar: { type: ['string', 'null'] },
          isVerified: { type: 'boolean' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      AuthTokens: {
        type: 'object',
        required: ['accessToken', 'refreshToken'],
        properties: {
          accessToken: { type: 'string' },
          refreshToken: { type: 'string' },
        },
      },
      LoginResponse: {
        type: 'object',
        required: ['user', 'tokens'],
        properties: {
          user: dataRef('User'),
          tokens: dataRef('AuthTokens'),
        },
      },
      Organization: {
        type: 'object',
        required: ['id', 'name', 'slug'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          slug: { type: 'string' },
          description: { type: ['string', 'null'] },
          logoUrl: { type: ['string', 'null'] },
          deletedAt: { type: ['string', 'null'], format: 'date-time' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      Membership: {
        type: 'object',
        required: ['id', 'userId', 'organizationId', 'role'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          userId: { type: 'string', format: 'uuid' },
          organizationId: { type: 'string', format: 'uuid' },
          role: dataRef('MembershipRole'),
          joinedAt: { type: 'string', format: 'date-time' },
        },
      },
      Project: {
        type: 'object',
        required: ['id', 'organizationId', 'name', 'key', 'status'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          organizationId: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          key: { type: 'string' },
          description: { type: ['string', 'null'] },
          status: dataRef('ProjectStatus'),
          settings: { type: 'object', additionalProperties: true },
          taskCount: { type: 'integer' },
          deletedAt: { type: ['string', 'null'], format: 'date-time' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      Task: {
        type: 'object',
        required: [
          'id',
          'projectId',
          'title',
          'status',
          'priority',
          'version',
          'labels',
          'commentCount',
        ],
        properties: {
          id: { type: 'string', format: 'uuid' },
          projectId: { type: 'string', format: 'uuid' },
          title: { type: 'string' },
          description: { type: ['string', 'null'] },
          status: dataRef('TaskStatus'),
          priority: dataRef('TaskPriority'),
          creatorId: { type: 'string', format: 'uuid' },
          assigneeId: { type: ['string', 'null'], format: 'uuid' },
          dueDate: { type: ['string', 'null'], format: 'date-time' },
          estimatedHours: { type: ['number', 'null'] },
          actualHours: { type: ['number', 'null'] },
          version: { type: 'integer', minimum: 1 },
          labels: {
            type: 'array',
            description: 'Live labels attached to the task.',
            items: {
              type: 'object',
              required: ['id', 'name', 'color'],
              properties: {
                id: { type: 'string', format: 'uuid' },
                name: { type: 'string' },
                color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
              },
            },
          },
          commentCount: {
            type: 'integer',
            minimum: 0,
            description: 'Live comments only (soft-deleted comments are excluded).',
          },
          deletedAt: { type: ['string', 'null'], format: 'date-time' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      Comment: {
        type: 'object',
        required: ['id', 'taskId', 'authorId', 'content', 'createdAt', 'updatedAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          taskId: { type: 'string', format: 'uuid' },
          authorId: { type: 'string', format: 'uuid' },
          content: { type: 'string' },
          author: {
            type: 'object',
            description: 'Embedded author summary; never exposes credentials.',
            required: ['id', 'name', 'email'],
            properties: {
              id: { type: 'string', format: 'uuid' },
              name: { type: 'string' },
              email: { type: 'string', format: 'email' },
            },
          },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      Label: {
        type: 'object',
        required: ['id', 'organizationId', 'name', 'color', 'createdAt', 'updatedAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          organizationId: { type: 'string', format: 'uuid' },
          name: { type: 'string', minLength: 1, maxLength: 50 },
          color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      WebhookEndpoint: {
        type: 'object',
        required: ['id', 'organizationId', 'url', 'events', 'active', 'createdAt', 'updatedAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          organizationId: { type: 'string', format: 'uuid' },
          url: {
            type: 'string',
            format: 'uri',
            description: 'Public http(s) destination; private and link-local hosts are rejected.',
          },
          events: {
            type: 'array',
            minItems: 1,
            items: { type: 'string', enum: ['task.done'] },
          },
          active: { type: 'boolean' },
          secret: {
            type: 'string',
            description:
              'Present only in create and rotate-secret responses (64 hex chars). ' +
              'Listings and updates never include it.',
          },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      CreateWebhook: {
        type: 'object',
        required: ['url'],
        properties: {
          url: {
            type: 'string',
            format: 'uri',
            description: 'Public http(s) destination; private and link-local hosts are rejected.',
          },
          events: {
            type: 'array',
            minItems: 1,
            default: ['task.done'],
            items: { type: 'string', enum: ['task.done'] },
          },
          active: { type: 'boolean', default: true },
        },
      },
      UpdateWebhook: {
        type: 'object',
        minProperties: 1,
        properties: {
          url: {
            type: 'string',
            format: 'uri',
            description: 'Public http(s) destination; private and link-local hosts are rejected.',
          },
          events: {
            type: 'array',
            minItems: 1,
            items: { type: 'string', enum: ['task.done'] },
          },
          active: { type: 'boolean' },
        },
      },
      WebhookDelivery: {
        type: 'object',
        required: [
          'id',
          'endpointId',
          'event',
          'payload',
          'status',
          'attempts',
          'createdAt',
        ],
        properties: {
          id: {
            type: 'string',
            format: 'uuid',
            description: 'Stable delivery id also sent as x-taskflow-delivery.',
          },
          endpointId: { type: 'string', format: 'uuid' },
          outboxEventId: { type: ['string', 'null'], format: 'uuid' },
          event: { type: 'string', enum: ['task.done'] },
          payload: { type: 'object', additionalProperties: true },
          status: { type: 'string', enum: ['PENDING', 'SUCCESS', 'FAILED'] },
          responseStatus: { type: ['integer', 'null'] },
          responseBody: { type: ['string', 'null'] },
          attempts: { type: 'integer', minimum: 0 },
          lastError: { type: ['string', 'null'] },
          createdAt: { type: 'string', format: 'date-time' },
          deliveredAt: { type: ['string', 'null'], format: 'date-time' },
        },
      },
      ProjectMetrics: {
        type: 'object',
        required: ['projectId', 'total', 'counts', 'completionRate', 'updatedAt'],
        properties: {
          projectId: { type: 'string', format: 'uuid' },
          total: { type: 'integer', minimum: 0 },
          counts: {
            type: 'object',
            required: ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE', 'CANCELLED'],
            properties: {
              TODO: { type: 'integer', minimum: 0 },
              IN_PROGRESS: { type: 'integer', minimum: 0 },
              IN_REVIEW: { type: 'integer', minimum: 0 },
              DONE: { type: 'integer', minimum: 0 },
              CANCELLED: { type: 'integer', minimum: 0 },
            },
          },
          completionRate: { type: 'number', minimum: 0, maximum: 1 },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      ActivityLog: {
        type: 'object',
        required: ['id', 'organizationId', 'entityType', 'entityId', 'action', 'metadata', 'createdAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          organizationId: { type: 'string', format: 'uuid' },
          actorId: { type: 'string', format: 'uuid' },
          entityType: {
            type: 'string',
            enum: ['task', 'project', 'membership', 'comment', 'label', 'webhook'],
          },
          entityId: { type: 'string', format: 'uuid' },
          action: { type: 'string' },
          metadata: { type: 'object', additionalProperties: true },
          requestId: { type: ['string', 'null'] },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      RegisterRequest: {
        type: 'object',
        required: ['name', 'email', 'password'],
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 100 },
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 8 },
        },
      },
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 1 },
        },
      },
      RefreshRequest: {
        type: 'object',
        properties: {
          refreshToken: { type: 'string' },
        },
      },
      ChangePasswordRequest: {
        type: 'object',
        required: ['currentPassword', 'newPassword'],
        properties: {
          currentPassword: { type: 'string', minLength: 1 },
          newPassword: { type: 'string', minLength: 8, maxLength: 100 },
        },
      },
      VerifyEmailRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['email'],
        properties: {
          email: { type: 'string', format: 'email' },
        },
      },
      VerifyEmailConfirmRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['token'],
        properties: {
          token: { type: 'string', minLength: 1 },
        },
      },
      ForgotPasswordRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['email'],
        properties: {
          email: { type: 'string', format: 'email' },
        },
      },
      ResetPasswordRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['token', 'newPassword'],
        properties: {
          token: { type: 'string', minLength: 1 },
          newPassword: { type: 'string', minLength: 8, maxLength: 100 },
        },
      },
      UpdateProfileRequest: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 100 },
          email: { type: 'string', format: 'email' },
          avatar: { type: ['string', 'null'] },
        },
      },
      UpdateAvatarRequest: {
        type: 'object',
        required: ['avatar'],
        properties: {
          avatar: { type: ['string', 'null'] },
        },
      },
      CreateOrganizationRequest: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 100 },
          description: { type: 'string' },
          logoUrl: { type: 'string' },
        },
      },
      UpdateOrganizationRequest: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 100 },
          description: { type: 'string' },
          logoUrl: { type: 'string' },
        },
      },
      InviteMemberRequest: {
        type: 'object',
        required: ['email'],
        properties: {
          email: { type: 'string', format: 'email' },
          role: dataRef('AssignableRole'),
        },
      },
      UpdateMemberRoleRequest: {
        type: 'object',
        required: ['role'],
        properties: {
          role: dataRef('AssignableRole'),
        },
      },
      CreateProjectRequest: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 100 },
          key: { type: 'string', pattern: '^[A-Z0-9]+$', minLength: 2, maxLength: 10 },
          description: { type: 'string', maxLength: 500 },
          startDate: { type: 'string', format: 'date-time' },
          endDate: { type: 'string', format: 'date-time' },
          settings: { type: 'object', additionalProperties: true },
        },
      },
      UpdateProjectRequest: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 100 },
          key: { type: 'string', pattern: '^[A-Z0-9]+$', minLength: 2, maxLength: 10 },
          description: { type: 'string', maxLength: 500 },
          status: dataRef('ProjectStatus'),
          startDate: { type: 'string', format: 'date-time' },
          endDate: { type: 'string', format: 'date-time' },
          settings: { type: 'object', additionalProperties: true },
        },
      },
      CreateTaskRequest: {
        type: 'object',
        required: ['title'],
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 200 },
          description: { type: 'string' },
          status: dataRef('TaskStatus'),
          priority: dataRef('TaskPriority'),
          assigneeId: { type: 'string', format: 'uuid' },
          dueDate: { type: 'string', format: 'date-time' },
          estimatedHours: { type: 'number' },
        },
      },
      UpdateTaskRequest: {
        type: 'object',
        required: ['version'],
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 200 },
          description: { type: 'string' },
          status: dataRef('TaskStatus'),
          priority: dataRef('TaskPriority'),
          assigneeId: { type: ['string', 'null'], format: 'uuid' },
          dueDate: { type: ['string', 'null'], format: 'date-time' },
          estimatedHours: { type: ['number', 'null'] },
          actualHours: { type: ['number', 'null'] },
          version: { type: 'integer', minimum: 1 },
        },
      },
      CreateCommentRequest: {
        type: 'object',
        required: ['content'],
        additionalProperties: false,
        properties: {
          content: { type: 'string', minLength: 1, maxLength: 5000 },
        },
      },
      UpdateCommentRequest: {
        type: 'object',
        required: ['content'],
        additionalProperties: false,
        properties: {
          content: { type: 'string', minLength: 1, maxLength: 5000 },
        },
      },
      CreateLabelRequest: {
        type: 'object',
        required: ['name'],
        additionalProperties: false,
        properties: {
          name: {
            type: 'string',
            minLength: 1,
            maxLength: 50,
            description: 'Unique per organization, case-insensitively, among live labels.',
          },
          color: {
            type: 'string',
            pattern: '^#[0-9a-fA-F]{6}$',
            default: '#64748b',
          },
        },
      },
      UpdateLabelRequest: {
        type: 'object',
        additionalProperties: false,
        description: 'At least one of `name` or `color` must be provided.',
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 50 },
          color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
        },
      },
      Health: {
        type: 'object',
        required: ['status'],
        properties: { status: { type: 'string', const: 'ok' } },
      },
    },
  },
};
