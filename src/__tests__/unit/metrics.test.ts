import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createMetricsRouter, type MetricsRouterOptions } from '../../modules/metrics/metrics.routes';
import { httpMetricsMiddleware } from '../../shared/observability/http-metrics';
import { startMetricsServer } from '../../shared/observability/metrics-server';
import {
  authFailuresTotal,
  renderMetrics,
  resetMetrics,
  webhookDeliveriesTotal,
} from '../../shared/observability/metrics';

const metricsApp = (options: MetricsRouterOptions) => {
  const app = express();
  app.use(httpMetricsMiddleware);
  app.use('/metrics', createMetricsRouter(options));
  app.use((_req, res) => {
    res.status(404).json({ notFound: true });
  });
  return app;
};

describe('metrics endpoint and registry', () => {
  beforeEach(() => {
    resetMetrics();
  });

  it('requires the configured bearer token and renders Prometheus text', async () => {
    const app = metricsApp({ enabled: true, token: 'scrape-token-123456' });
    authFailuresTotal.inc({ reason: 'invalid_credentials' });
    webhookDeliveriesTotal.inc({ event: 'task.done', outcome: 'failure' });

    const missing = await request(app).get('/metrics');
    expect(missing.status).toBe(401);
    expect(missing.body.code).toBe('UNAUTHORIZED');

    const wrong = await request(app)
      .get('/metrics')
      .set('authorization', 'Bearer wrong-token-value');
    expect(wrong.status).toBe(401);

    const ok = await request(app)
      .get('/metrics')
      .set('authorization', 'Bearer scrape-token-123456');
    expect(ok.status).toBe(200);
    expect(ok.headers['content-type']).toContain('text/plain');
    expect(ok.text).toContain('# TYPE taskflow_auth_failures_total counter');
    expect(ok.text).toContain(
      'taskflow_auth_failures_total{reason="invalid_credentials"} 1',
    );
    expect(ok.text).toContain(
      'taskflow_webhook_deliveries_total{event="task.done",outcome="failure"} 1',
    );
    expect(ok.text).toContain('# HELP taskflow_db_pool_errors_total');
  });

  it('stays hidden when disabled or when no token is configured', async () => {
    const withoutToken = metricsApp({ enabled: true, token: undefined });
    expect((await request(withoutToken).get('/metrics')).status).toBe(404);

    const disabled = metricsApp({ enabled: false, token: 'scrape-token-123456' });
    expect(
      (
        await request(disabled)
          .get('/metrics')
          .set('authorization', 'Bearer scrape-token-123456')
      ).status,
    ).toBe(404);
  });

  it('serves the worker metrics listener with bearer auth and closes it cleanly', async () => {
    const unauthorized = await startMetricsServer({
      enabled: true,
      token: 'worker-scrape-token-123',
      port: 0,
      host: '127.0.0.1',
    });
    expect(unauthorized).toBeDefined();
    try {
      const base = `http://127.0.0.1:${unauthorized!.port}`;
      expect((await fetch(`${base}/metrics`)).status).toBe(401);
      expect(
        (
          await fetch(`${base}/metrics`, {
            headers: { authorization: 'Bearer wrong-token-123' },
          })
        ).status,
      ).toBe(401);
      expect((await fetch(`${base}/other`)).status).toBe(404);

      authFailuresTotal.inc({ reason: 'invalid_access_token' });
      const ok = await fetch(`${base}/metrics`, {
        headers: { authorization: 'Bearer worker-scrape-token-123' },
      });
      expect(ok.status).toBe(200);
      expect(ok.headers.get('content-type')).toContain('text/plain');
      expect(await ok.text()).toContain(
        'taskflow_auth_failures_total{reason="invalid_access_token"} 1',
      );
    } finally {
      await unauthorized!.close();
    }

    expect(
      await startMetricsServer({
        enabled: true,
        token: undefined,
        port: 0,
        host: '127.0.0.1',
      }),
    ).toBeUndefined();
    expect(
      await startMetricsServer({
        enabled: false,
        token: 'worker-scrape-token-123',
        port: 0,
        host: '127.0.0.1',
      }),
    ).toBeUndefined();
  });

  it('records request count and latency by matched route pattern', async () => {
    const app = express();
    app.use(httpMetricsMiddleware);
    app.get('/ping', (_req, res) => {
      res.status(204).end();
    });

    await request(app).get('/ping');

    const rendered = renderMetrics();
    expect(rendered).toContain(
      'taskflow_http_requests_total{method="GET",route="/ping",status="204"} 1',
    );
    expect(rendered).toContain(
      'taskflow_http_request_duration_seconds_count{method="GET",route="/ping",status="204"} 1',
    );
    expect(rendered).toContain(
      'taskflow_http_request_duration_seconds_bucket{method="GET",route="/ping",status="204",le="+Inf"} 1',
    );
  });
});
