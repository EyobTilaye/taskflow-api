import { Router } from 'express';
import { authRoutes } from '../modules/auth/auth.routes';
import { userRoutes } from '../modules/user/user.routes';
import { organizationRoutes } from '../modules/organization/organization.routes';
import {
  organizationProjectRoutes,
  projectRoutes,
} from '../modules/project/project.routes';
import { projectTaskRoutes, taskRoutes } from '../modules/task/task.routes';
import { taskCommentRoutes, commentRoutes } from '../modules/comment/comment.routes';
import { organizationLabelRoutes, labelRoutes } from '../modules/label/label.routes';
import { organizationWebhookRoutes } from '../modules/webhook/webhook.routes';
import { activityRoutes } from '../modules/activity/activity.routes';
import { openapiDocument } from '../docs/openapi';
import { writeRateLimiter } from '../shared/middleware/rateLimit';

/**
 * One versioned API router. Modules are mounted on their resource prefixes so
 * a blanket `router.use(authenticate)` can only affect that resource — never an
 * unrelated path under `/api`.
 */
const v1 = Router();

// P3-4: the committed OpenAPI contract is the stable frontend-facing surface.
v1.get('/docs', (_req, res) => {
  res.json(openapiDocument);
});
v1.get('/openapi.json', (_req, res) => {
  res.json(openapiDocument);
});

v1.use('/auth', authRoutes);

// Auth keeps its own strict buckets; all remaining writes get a moderate limit.
v1.use(writeRateLimiter);

v1.use('/users', userRoutes);

// Organization-scoped collections stay nested under their parent resource.
v1.use('/organizations', organizationRoutes);
v1.use('/organizations', organizationProjectRoutes);
v1.use('/organizations', organizationLabelRoutes);
v1.use('/organizations', organizationWebhookRoutes);
v1.use('/organizations', activityRoutes);

// Project-scoped collections and flat item routes.
v1.use('/projects', projectRoutes);
v1.use('/projects', projectTaskRoutes);
v1.use('/tasks', taskRoutes);
v1.use('/tasks', taskCommentRoutes);
v1.use('/comments', commentRoutes);
v1.use('/labels', labelRoutes);

export { v1 };
