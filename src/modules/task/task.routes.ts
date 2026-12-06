import { Router } from 'express';
import * as taskController from './task.controller';
import { validate } from '../../shared/middleware/validate';
import { authenticate } from '../../shared/middleware/auth';
import {
  requirePermission,
  resolveProjectTenant,
  resolveTaskTenant,
} from '../../shared/middleware/tenant';
import { PERMISSIONS } from '../../shared/auth/permissions';
import { idempotency } from '../../shared/middleware/idempotency';
import { createTaskSchema, taskListSchema, updateTaskSchema } from './task.dto';

// Project-scoped collection routes are mounted under `/projects`.
const projectTaskRoutes = Router();
projectTaskRoutes.use(authenticate);

projectTaskRoutes.post(
  '/:projectId/tasks',
  resolveProjectTenant,
  requirePermission(PERMISSIONS.TASK_CREATE),
  idempotency(),
  validate(createTaskSchema),
  taskController.createTask,
);

projectTaskRoutes.get(
  '/:projectId/tasks',
  resolveProjectTenant,
  validate(taskListSchema, 'query'),
  taskController.listTasks,
);

// Task-scoped item routes are mounted under `/tasks`.
const taskRoutes = Router();
taskRoutes.use(authenticate);

taskRoutes.get('/:id', resolveTaskTenant, taskController.getTaskById);

// PATCH is the only partial-update route; PUT was removed (P2-1).
taskRoutes.patch(
  '/:id',
  resolveTaskTenant,
  requirePermission(PERMISSIONS.TASK_UPDATE),
  validate(updateTaskSchema),
  taskController.updateTask,
);

taskRoutes.delete(
  '/:id',
  resolveTaskTenant,
  requirePermission(PERMISSIONS.TASK_DELETE),
  taskController.deleteTask,
);

// Label attachment is idempotent and shared by MANAGER/MEMBER via LABEL_ASSIGN.
taskRoutes.post(
  '/:id/labels/:labelId',
  resolveTaskTenant,
  requirePermission(PERMISSIONS.LABEL_ASSIGN),
  taskController.attachLabel,
);

taskRoutes.delete(
  '/:id/labels/:labelId',
  resolveTaskTenant,
  requirePermission(PERMISSIONS.LABEL_ASSIGN),
  taskController.detachLabel,
);

export { projectTaskRoutes, taskRoutes };
