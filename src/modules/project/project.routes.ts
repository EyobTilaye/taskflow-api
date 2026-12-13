import { Router } from 'express';
import * as projectController from './project.controller';
import { validate } from '../../shared/middleware/validate';
import { authenticate } from '../../shared/middleware/auth';
import {
  requireOrgMembership,
  requirePermission,
  resolveProjectTenant,
  resolveProjectTenantIncludingDeleted,
} from '../../shared/middleware/tenant';
import { PERMISSIONS } from '../../shared/auth/permissions';
import { idempotency } from '../../shared/middleware/idempotency';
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
  idempotency(),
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

// Read-only progress counters; computed from tasks and cached in Redis.
projectRoutes.get(
  '/:id/metrics',
  resolveProjectTenant,
  projectController.getProjectMetrics,
);

projectRoutes.put(
  '/:id',
  resolveProjectTenant,
  requirePermission(PERMISSIONS.PROJECT_UPDATE),
  validate(updateProjectSchema),
  projectController.updateProject,
);

// Archive is an explicit action; DELETE is reserved for permanent removal.
projectRoutes.post(
  '/:id/archive',
  resolveProjectTenant,
  requirePermission(PERMISSIONS.PROJECT_ARCHIVE),
  projectController.archiveProject,
);

projectRoutes.delete(
  '/:id',
  resolveProjectTenantIncludingDeleted,
  requirePermission(PERMISSIONS.PROJECT_DELETE),
  projectController.deleteProject,
);

// Restore must see the archived row it is bringing back.
projectRoutes.post(
  '/:id/restore',
  resolveProjectTenantIncludingDeleted,
  requirePermission(PERMISSIONS.PROJECT_UPDATE),
  projectController.restoreProject,
);

export { organizationProjectRoutes, projectRoutes };
