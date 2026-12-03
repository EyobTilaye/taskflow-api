import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { config } from './config/env';
import { errorHandler } from './shared/middleware/errorHandler';
import { notFoundHandler } from './shared/middleware/route-not-found.middleware';
import { userRoutes } from './modules/user/user.routes';
import { authRoutes } from './modules/auth/auth.routes';
import { organizationRoutes } from './modules/organization/organization.routes';
import { projectRoutes } from './modules/project/project.routes';
import { taskRoutes } from './modules/task/task.routes';
import { activityRoutes } from './modules/activity/activity.routes';
import { healthRouter } from './modules/health/health.router';

export const createApp = () => {
  const app = express();

  // Security
  app.use(helmet());
  app.use(cors({ origin: config.security.corsOrigin }));

  // Logging
  if (config.env !== 'production') {
    app.use(morgan('dev'));
  }

  // Body parsing
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  // Health check
  app.use('/health', healthRouter);

  // API routes
  app.use('/api/users/', userRoutes);
  app.use('/api/auth/', authRoutes);
  app.use('/api/organization/', organizationRoutes);
  app.use('/api/', projectRoutes);
  app.use('/api/v1', taskRoutes);
  app.use('/api/v1', activityRoutes);

  // 404 for unmatched routes
  app.use(notFoundHandler);

  // Error handling
  app.use(errorHandler);

  return app;
};

export const app = createApp();