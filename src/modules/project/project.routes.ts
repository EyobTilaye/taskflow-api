import { Router } from 'express';
import * as projectController from './project.controller';
import { validate } from '../../shared/middleware/validate';
import { authenticate } from '../../shared/middleware/auth';
import {
  requireOrgMembership,
  requirePermission,
  resolveProjectTenant,
} from '../../shared/middleware/tenant';
import { PERMISSIONS } from '../../shared/auth/permissions';
import {
  createProjectSchema,
  updateProjectSchema,
  projectListSchema,
} from './project.dto';

// Collection routes are mounted under `/organizations/:organizationId/projects`.
const organizationProjectRoutes = Router();
organizationProjectRoutes.use(authenticate);

organizationProjectRoutes.post(
  '/:organizationId/projects',
  requireOrgMembership('organizationId'),
  requirePermission(PERMISSIONS.PROJECT_CREATE),
  validate(createProjectSchema),
  projectController.createProject,
);

organizationProjectRoutes.get(
  '/:organizationId/projects',
  requireOrgMembership('organizationId'),
  validate(projectListSchema, 'query'),
  projectController.listProjects,
);

organizationProjectRoutes.get(
  '/:organizationId/projects/stats',
  requireOrgMembership('organizationId'),
  projectController.getProjectStats,
);

// Item routes are mounted under `/projects`.
const projectRoutes = Router();
projectRoutes.use(authenticate);

projectRoutes.get('/:id', resolveProjectTenant, projectController.getProjectById);

projectRoutes.put(
  '/:id',
  resolveProjectTenant,
  requirePermission(PERMISSIONS.PROJECT_UPDATE),
  validate(updateProjectSchema),
  projectController.updateProject,
);

projectRoutes.delete(
  '/:id',
  resolveProjectTenant,
  requirePermission(PERMISSIONS.PROJECT_ARCHIVE),
  projectController.archiveProject,
);

projectRoutes.post(
  '/:id/restore',
  resolveProjectTenant,
  requirePermission(PERMISSIONS.PROJECT_UPDATE),
  projectController.restoreProject,
);

export { organizationProjectRoutes, projectRoutes };
