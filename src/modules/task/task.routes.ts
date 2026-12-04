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
import { createTaskSchema, taskListSchema, updateTaskSchema } from './task.dto';

// Project-scoped collection routes are mounted under `/projects`.
const projectTaskRoutes = Router();
projectTaskRoutes.use(authenticate);

projectTaskRoutes.post(
  '/:projectId/tasks',
  resolveProjectTenant,
  requirePermission(PERMISSIONS.TASK_CREATE),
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

taskRoutes.put(
  '/:id',
  resolveTaskTenant,
  requirePermission(PERMISSIONS.TASK_UPDATE),
  validate(updateTaskSchema),
  taskController.updateTask,
);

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

export { projectTaskRoutes, taskRoutes };
