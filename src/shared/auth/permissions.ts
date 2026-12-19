import { MembershipRole } from '@prisma/client';

/**
 * Single source of truth for the permission system.
 * Handlers and services must never compare role strings directly.
 */

export const PERMISSIONS = {
  ORG_UPDATE: 'org:update',
  ORG_DELETE: 'org:delete',
  MEMBER_INVITE: 'member:invite',
  MEMBER_REMOVE: 'member:remove',
  MEMBER_ROLE_UPDATE: 'member:role:update',
  PROJECT_CREATE: 'project:create',
  PROJECT_UPDATE: 'project:update',
  PROJECT_ARCHIVE: 'project:archive',
  PROJECT_DELETE: 'project:delete',
  TASK_CREATE: 'task:create',
  TASK_ASSIGN: 'task:assign',
  TASK_UPDATE: 'task:update',
  TASK_DELETE: 'task:delete',
  COMMENT_CREATE: 'comment:create',
  COMMENT_UPDATE: 'comment:update',
  COMMENT_DELETE: 'comment:delete',
  COMMENT_MODERATE: 'comment:moderate',
  LABEL_CREATE: 'label:create',
  LABEL_UPDATE: 'label:update',
  LABEL_DELETE: 'label:delete',
  LABEL_ASSIGN: 'label:assign',
  WEBHOOK_MANAGE: 'webhook:manage',
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

const ROLE_PERMISSIONS: Record<MembershipRole, readonly Permission[]> = {
  [MembershipRole.OWNER]: Object.values(PERMISSIONS),
  [MembershipRole.ADMIN]: [
    PERMISSIONS.ORG_UPDATE,
    PERMISSIONS.MEMBER_INVITE,
    PERMISSIONS.MEMBER_REMOVE,
    PERMISSIONS.MEMBER_ROLE_UPDATE,
    PERMISSIONS.PROJECT_CREATE,
    PERMISSIONS.PROJECT_UPDATE,
    PERMISSIONS.PROJECT_ARCHIVE,
    PERMISSIONS.PROJECT_DELETE,
    PERMISSIONS.TASK_CREATE,
    PERMISSIONS.TASK_ASSIGN,
    PERMISSIONS.TASK_UPDATE,
    PERMISSIONS.TASK_DELETE,
    PERMISSIONS.COMMENT_CREATE,
    PERMISSIONS.COMMENT_UPDATE,
    PERMISSIONS.COMMENT_DELETE,
    PERMISSIONS.COMMENT_MODERATE,
    PERMISSIONS.LABEL_CREATE,
    PERMISSIONS.LABEL_UPDATE,
    PERMISSIONS.LABEL_DELETE,
    PERMISSIONS.LABEL_ASSIGN,
    PERMISSIONS.WEBHOOK_MANAGE,
  ],
  [MembershipRole.MANAGER]: [
    PERMISSIONS.PROJECT_CREATE,
    PERMISSIONS.PROJECT_UPDATE,
    PERMISSIONS.TASK_CREATE,
    PERMISSIONS.TASK_ASSIGN,
    PERMISSIONS.TASK_UPDATE,
    PERMISSIONS.TASK_DELETE,
    PERMISSIONS.COMMENT_CREATE,
    PERMISSIONS.COMMENT_UPDATE,
    PERMISSIONS.COMMENT_DELETE,
    PERMISSIONS.LABEL_CREATE,
    PERMISSIONS.LABEL_UPDATE,
    PERMISSIONS.LABEL_ASSIGN,
  ],
  [MembershipRole.MEMBER]: [
    PERMISSIONS.TASK_CREATE,
    PERMISSIONS.TASK_UPDATE,
    PERMISSIONS.COMMENT_CREATE,
    PERMISSIONS.COMMENT_UPDATE,
    PERMISSIONS.COMMENT_DELETE,
    PERMISSIONS.LABEL_ASSIGN,
  ],
  [MembershipRole.GUEST]: [],
};

export const can = (role: MembershipRole, permission: Permission): boolean =>
  ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
