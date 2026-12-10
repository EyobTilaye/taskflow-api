import { NextFunction, Request, Response } from 'express';
import * as orgRepository from '../../modules/organization/organization.repository';
import { getMembership } from '../../modules/organization/membership.cache';
import * as projectRepository from '../../modules/project/project.repository';
import * as taskRepository from '../../modules/task/task.repository';
import * as commentRepository from '../../modules/comment/comment.repository';
import * as labelRepository from '../../modules/label/label.repository';
import { AuthorizationError, NotFoundError } from '../types/errors';
import { Permission, can } from '../auth/permissions';
import { patchContext } from '../observability/context';

/**
 * Tenant isolation middleware.
 *
 * Every route that touches an organization-scoped resource must first resolve
 * the caller's membership, so a user from Org A can never read or mutate
 * Org B data. Permission checks are done here, not inside route handlers.
 */

const requireUserId = (req: Request): string => {
  if (!req.user?.userId) {
    throw new AuthorizationError('Not authenticated');
  }
  return req.user.userId;
};

const getParam = (value: string | string[] | undefined): string => {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value ?? '';
};

const checkMembership = async (
  req: Request,
  userId: string,
  organizationId: string,
  notFoundResource: string = 'Organization',
) => {
  if (!organizationId) {
    throw new NotFoundError(notFoundResource);
  }

  const organization = await orgRepository.findById(organizationId);
  if (!organization) {
    throw new NotFoundError(notFoundResource);
  }

  const membership = await getMembership(userId, organizationId);
  if (!membership) {
    // Foreign and missing resources are intentionally indistinguishable: a
    // non-member gets the same 404 as an unknown id, so the API never confirms
    // that another tenant's resource exists. Members without a permission still
    // get 403 from requirePermission below.
    throw new NotFoundError(notFoundResource);
  }

  req.membership = {
    id: membership.id,
    userId,
    organizationId,
    role: membership.role,
  };
  req.organizationId = organizationId;
  patchContext({ organizationId });
};

/**
 * Resolves the caller's membership from a route param holding an organization id.
 * Use `param` when the org id is not under `:id` (e.g. `:organizationId`).
 */
export const requireOrgMembership = (param: string = 'id') => {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = requireUserId(req);
      await checkMembership(req, userId, getParam(req.params[param]));
      next();
    } catch (error) {
      next(error);
    }
  };
};

const resolveProjectMembership = async (
  req: Request,
  includeDeleted: boolean,
): Promise<void> => {
  const userId = requireUserId(req);
  const projectId = getParam(req.params.projectId) || getParam(req.params.id);
  const project = includeDeleted
    ? await projectRepository.findByIdIncludingDeleted(projectId)
    : await projectRepository.findById(projectId);
  if (!project) {
    throw new NotFoundError('Project');
  }
  await checkMembership(req, userId, project.organizationId, 'Project');
};

/**
 * Resolves the caller's membership using a project id in route params.
 * Accepts `:projectId` or `:id` for compatibility with project- and task-scoped routes.
 * Archived (soft-deleted) projects are treated as missing.
 */
export const resolveProjectTenant = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    await resolveProjectMembership(req, false);
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Like `resolveProjectTenant`, but also resolves archived projects. Restore and
 * permanent-delete routes need the archived row to act on it.
 */
export const resolveProjectTenantIncludingDeleted = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    await resolveProjectMembership(req, true);
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Resolves the caller's membership using a task id in `req.params.id`.
 * Loads task -> project -> organization, then verifies membership.
 */
export const resolveTaskTenant = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = requireUserId(req);
    const task = await taskRepository.findByIdWithProject(getParam(req.params.id));
    if (!task || !task.project || task.project.deletedAt) {
      throw new NotFoundError('Task');
    }
    await checkMembership(req, userId, task.project.organizationId, 'Task');
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Resolves the caller's membership using a comment id in `req.params.id`.
 * Loads comment -> task -> project -> organization, then verifies membership.
 * Soft-deleted comments, tasks, and projects are treated as missing.
 */
export const resolveCommentTenant = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = requireUserId(req);
    const comment = await commentRepository.findByIdWithTask(getParam(req.params.id));
    if (
      !comment ||
      comment.task.deletedAt ||
      comment.task.project.deletedAt
    ) {
      throw new NotFoundError('Comment');
    }
    await checkMembership(
      req,
      userId,
      comment.task.project.organizationId,
      'Comment',
    );
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Resolves the caller's membership using a label id in `req.params.id`.
 * Loads label -> organization, then verifies membership. Soft-deleted labels
 * and organizations are treated as missing.
 */
export const resolveLabelTenant = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = requireUserId(req);
    const label = await labelRepository.findByIdWithOrg(getParam(req.params.id));
    if (!label || !label.organization || label.organization.deletedAt) {
      throw new NotFoundError('Label');
    }
    await checkMembership(req, userId, label.organization.id, 'Label');
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Role-based gate. Must run after a membership-resolving middleware so that
 * `req.membership` is available.
 */
export const requirePermission = (permission: Permission) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const role = req.membership?.role;
    if (!role) {
      next(new AuthorizationError('Not a member of this organization'));
      return;
    }
    if (!can(role, permission)) {
      next(new AuthorizationError('You do not have permission to perform this action'));
      return;
    }
    next();
  };
};
