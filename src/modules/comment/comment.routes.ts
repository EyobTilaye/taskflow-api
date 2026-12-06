import { Router } from 'express';
import * as commentController from './comment.controller';
import { authenticate } from '../../shared/middleware/auth';
import {
  requirePermission,
  resolveCommentTenant,
  resolveTaskTenant,
} from '../../shared/middleware/tenant';
import { PERMISSIONS } from '../../shared/auth/permissions';
import { idempotency } from '../../shared/middleware/idempotency';
import { validate } from '../../shared/middleware/validate';
import { commentListSchema, createCommentSchema, updateCommentSchema } from './comment.dto';

// Task-scoped collection routes are mounted under `/tasks`.
const taskCommentRoutes = Router();
taskCommentRoutes.use(authenticate);

taskCommentRoutes.get(
  '/:id/comments',
  resolveTaskTenant,
  validate(commentListSchema, 'query'),
  commentController.listComments,
);

taskCommentRoutes.post(
  '/:id/comments',
  resolveTaskTenant,
  requirePermission(PERMISSIONS.COMMENT_CREATE),
  idempotency(),
  validate(createCommentSchema),
  commentController.createComment,
);

// Comment-scoped item routes are mounted under `/comments`.
const commentRoutes = Router();
commentRoutes.use(authenticate);

commentRoutes.patch(
  '/:id',
  resolveCommentTenant,
  requirePermission(PERMISSIONS.COMMENT_UPDATE),
  validate(updateCommentSchema),
  commentController.updateComment,
);

commentRoutes.delete(
  '/:id',
  resolveCommentTenant,
  requirePermission(PERMISSIONS.COMMENT_DELETE),
  commentController.deleteComment,
);

export { taskCommentRoutes, commentRoutes };
