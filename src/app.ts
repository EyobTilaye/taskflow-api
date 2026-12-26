import express, { NextFunction, Request, Response } from 'express';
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
import { getContext } from './shared/observability/context';
import { httpMetricsMiddleware } from './shared/observability/http-metrics';
import { createMetricsRouter } from './modules/metrics/metrics.routes';
import { logger } from './shared/utils/logger/logger';

/**
 * Production access log. The context object is captured at registration time
 * because the response `finish` callback may run outside the AsyncLocalStorage
 * async resource created by the request middleware.
 */
const accessLog = (req: Request, res: Response, next: NextFunction): void => {
  const startedAt = process.hrtime.bigint();
  const context = getContext();

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const entry: Record<string, unknown> = {
      method: req.method,
      path: req.originalUrl,
      status: res.statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
      ip: req.ip,
      requestId: context?.requestId ?? req.requestId,
    };
    if (context?.userId !== undefined) entry.userId = context.userId;
    if (context?.organizationId !== undefined) entry.organizationId = context.organizationId;

    logger.info('http.request', entry);
  });

  next();
};

export const createApp = () => {
  const app = express();

  // Behind a load balancer, req.ip and rate-limit buckets depend on this.
  app.set('trust proxy', config.security.trustProxy);

  // Request ids must exist before logging and error handling.
  app.use(requestIdMiddleware);
  app.use(httpMetricsMiddleware);

  // Security
  app.use(helmet());
  app.use(
    cors({
      origin: config.security.corsOrigin,
      exposedHeaders: ['Idempotent-Replayed', 'X-Request-Id'],
    }),
  );

  // Logging: structured access logs in production, human-readable in dev.
  if (config.env === 'production') {
    app.use(accessLog);
  } else if (config.env !== 'test') {
    app.use(morgan('dev'));
  }

  // Body parsing
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  app.use(cookieParser());

  // Health check: root liveness alias plus the versioned API surface.
  app.use('/health', healthRouter);
  app.use('/api/v1/health', healthRouter);

  // Prometheus scrape endpoint (bearer-token protected; hidden without token).
  app.use('/metrics', createMetricsRouter());

  // API routes: one versioned router with distinct resource prefixes.
  app.use('/api/v1', v1);

  // 404 for unmatched routes
  app.use(notFoundHandler);

  // Error handling
  app.use(errorHandler);

  return app;
};

export const app = createApp();