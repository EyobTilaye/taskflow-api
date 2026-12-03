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

const router = Router();

router.use(authenticate);

// Project-scoped task routes
router.post(
  '/projects/:projectId/tasks',
  resolveProjectTenant,
  requirePermission(PERMISSIONS.TASK_CREATE),
  validate(createTaskSchema),
  taskController.createTask,
);

router.get(
  '/projects/:projectId/tasks',
  resolveProjectTenant,
  validate(taskListSchema, 'query'),
  taskController.listTasks,
);

// Task-scoped routes
router.get('/tasks/:id', resolveTaskTenant, taskController.getTaskById);

router.put(
  '/tasks/:id',
  resolveTaskTenant,
  requirePermission(PERMISSIONS.TASK_UPDATE),
  validate(updateTaskSchema),
  taskController.updateTask,
);

router.patch(
  '/tasks/:id',
  resolveTaskTenant,
  requirePermission(PERMISSIONS.TASK_UPDATE),
  validate(updateTaskSchema),
  taskController.updateTask,
);

router.delete(
  '/tasks/:id',
  resolveTaskTenant,
  requirePermission(PERMISSIONS.TASK_DELETE),
  taskController.deleteTask,
);

export const taskRoutes = router;
