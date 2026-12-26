import http from 'node:http';
import { config } from '../../config/env';
import { logger } from '../utils/logger/logger';
import { renderMetrics } from './metrics';
import { isMetricsAuthorized } from './metrics-auth';

export interface MetricsServerOptions {
  enabled?: boolean;
  token?: string;
  port?: number;
  host?: string;
}

export interface MetricsServerHandle {
  server: http.Server;
  port: number;
  close: () => Promise<void>;
}

const send = (
  res: http.ServerResponse,
  statusCode: number,
  contentType: string,
  body: string,
): void => {
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
  });
  res.end(body);
};

/**
 * Minimal Prometheus scrape listener for the worker process (which has no
 * Express server). It exposes only `GET /metrics`, requires the same
 * `METRICS_TOKEN` bearer auth as the API endpoint, and stays closed when
 * metrics are disabled or no token is configured.
 */
export const startMetricsServer = async (
  options: MetricsServerOptions = {},
): Promise<MetricsServerHandle | undefined> => {
  const enabled = options.enabled ?? config.observability.metrics.enabled;
  const token = options.token ?? config.observability.metrics.token;
  const port = options.port ?? config.observability.metrics.workerPort;
  const host = options.host ?? '0.0.0.0';

  if (!enabled || !token) return undefined;

  const server = http.createServer((req, res) => {
    const path = req.url?.split('?')[0];
    if (req.method !== 'GET' || path !== '/metrics') {
      send(res, 404, 'application/json; charset=utf-8', JSON.stringify({ code: 'NOT_FOUND' }));
      return;
    }
    if (!isMetricsAuthorized(req.headers.authorization, token)) {
      send(
        res,
        401,
        'application/json; charset=utf-8',
        JSON.stringify({ code: 'UNAUTHORIZED', message: 'Unauthorized' }),
      );
      return;
    }
    send(res, 200, 'text/plain; version=0.0.4; charset=utf-8', renderMetrics());
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });

  server.on('error', (error) => {
    logger.error('Worker metrics server error', { message: error.message });
  });

  const address = server.address();
  const boundPort = typeof address === 'object' && address ? address.port : port;
  logger.info('Metrics server listening', { port: boundPort, path: '/metrics' });

  return {
    server,
    port: boundPort,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
};
