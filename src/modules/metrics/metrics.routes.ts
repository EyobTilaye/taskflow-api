import { NextFunction, Request, Response, Router } from 'express';
import { config } from '../../config/env';
import { renderMetrics } from '../../shared/observability/metrics';
import { isMetricsAuthorized } from '../../shared/observability/metrics-auth';
import { sendError } from '../../shared/utils/response';

export interface MetricsRouterOptions {
  enabled?: boolean;
  token?: string;
}

/**
 * Prometheus scrape endpoint. It is deliberately outside `/api/v1`: the raw
 * text format is not wrapped in the JSON envelope. Access requires a bearer
 * token (`METRICS_TOKEN`); without a configured token the route stays hidden
 * (falls through to the normal 404 handler) so metrics are never public.
 */
export const createMetricsRouter = (options: MetricsRouterOptions = {}): Router => {
  const enabled = options.enabled ?? config.observability.metrics.enabled;
  const token = options.token ?? config.observability.metrics.token;
  const router = Router();

  router.get('/', (req: Request, res: Response, next: NextFunction) => {
    if (!enabled || !token) {
      next();
      return;
    }

    if (!isMetricsAuthorized(req.headers.authorization, token)) {
      sendError(res, 'Unauthorized', 401, { code: 'UNAUTHORIZED' });
      return;
    }

    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(renderMetrics());
  });

  return router;
};
