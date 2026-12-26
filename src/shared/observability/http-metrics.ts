import type { NextFunction, Request, Response } from 'express';
import { recordHttpRequest } from './metrics';

const routeLabel = (req: Request): string => {
  const route = req.route as { path?: unknown } | undefined;
  if (!route || typeof route.path !== 'string') return 'unmatched';

  const joined = `${req.baseUrl ?? ''}${route.path}`;
  if (joined.length > 1 && joined.endsWith('/')) return joined.slice(0, -1);
  return joined || '/';
};

/**
 * Records request count and duration once the response finishes. Labels use
 * the matched route pattern (not the raw URL) to keep cardinality bounded;
 * unmatched paths are grouped under `unmatched`.
 */
export const httpMetricsMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    const durationSeconds = Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;
    recordHttpRequest(req.method, routeLabel(req), res.statusCode, durationSeconds);
  });
  next();
};
