import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import { config } from './config/env';
import { errorHandler } from './shared/middleware/errorHandler';
import { notFoundHandler } from './shared/middleware/route-not-found.middleware';
import { requestIdMiddleware } from './shared/middleware/requestId';
import { healthRouter } from './modules/health/health.router';
import { v1 } from './routes/v1';

export const createApp = () => {
  const app = express();

  // Request ids must exist before logging and error handling.
  app.use(requestIdMiddleware);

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
  app.use(cookieParser());

  // Health check: root liveness alias plus the versioned API surface.
  app.use('/health', healthRouter);
  app.use('/api/v1/health', healthRouter);

  // API routes: one versioned router with distinct resource prefixes.
  app.use('/api/v1', v1);

  // 404 for unmatched routes
  app.use(notFoundHandler);

  // Error handling
  app.use(errorHandler);

  return app;
};

export const app = createApp();