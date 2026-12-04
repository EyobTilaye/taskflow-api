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

const router = Router();

// Scope authentication to project paths. A blanket `router.use(authenticate)`
// on a router mounted at `/api` also catches unrelated unmatched paths (e.g.
// a removed `/api/v1/users/login`) and turns the correct 404 into a misleading 401.
router.use('/organizations', authenticate);
router.use('/projects', authenticate);

// Project CRUD
router.post(
  '/organizations/:organizationId/projects',
  requireOrgMembership('organizationId'),
  requirePermission(PERMISSIONS.PROJECT_CREATE),
  validate(createProjectSchema),
  projectController.createProject,
);

router.get(
  '/organizations/:organizationId/projects',
  requireOrgMembership('organizationId'),
  validate(projectListSchema, 'query'),
  projectController.listProjects,
);

router.get(
  '/organizations/:organizationId/projects/stats',
  requireOrgMembership('organizationId'),
  projectController.getProjectStats,
);

router.get('/projects/:id', resolveProjectTenant, projectController.getProjectById);

router.put(
  '/projects/:id',
  resolveProjectTenant,
  requirePermission(PERMISSIONS.PROJECT_UPDATE),
  validate(updateProjectSchema),
  projectController.updateProject,
);

router.delete(
  '/projects/:id',
  resolveProjectTenant,
  requirePermission(PERMISSIONS.PROJECT_ARCHIVE),
  projectController.archiveProject,
);

router.post(
  '/projects/:id/restore',
  resolveProjectTenant,
  requirePermission(PERMISSIONS.PROJECT_UPDATE),
  projectController.restoreProject,
);

export const projectRoutes = router;
