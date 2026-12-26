import request from 'supertest';
import { afterEach, describe, it, expect } from 'vitest';
import { app } from '../app';
import { setDraining } from '../shared/observability/lifecycle';

/**
 * P1-6: health intentionally returns a raw `{ status: 'ok' }` body instead of
 * the API envelope so orchestrators can probe it directly. The root aliases
 * and the versioned mount expose the same liveness checks; `/ready` also
 * reports the database and Redis dependencies.
 */
describe('Health module', () => {
  afterEach(() => {
    setDraining(false);
  });

  it.each(['/health', '/health/live'])('keeps the root alias %s', async (path) => {
    const response = await request(app).get(path);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });

  it.each(['/health/ready', '/api/v1/health/ready'])(
    'reports dependency readiness at %s',
    async (path) => {
      const response = await request(app).get(path);

      expect(response.status).toBe(200);
      expect(response.body.status).toBe('ok');
      expect(response.body.checks.database).toBe('up');
      // Redis is optional: tests run without it unless REDIS_URL is set.
      expect(['up', 'disabled']).toContain(response.body.checks.redis);
      expect(response.body.checks.draining).toBe(false);
    },
  );

  it('fails readiness while draining but keeps liveness up', async () => {
    setDraining(true);

    const ready = await request(app).get('/health/ready');
    expect(ready.status).toBe(503);
    expect(ready.body.status).toBe('error');
    expect(ready.body.checks.draining).toBe(true);

    const live = await request(app).get('/health/live');
    expect(live.status).toBe(200);
    expect(live.body).toEqual({ status: 'ok' });
  });

  it.each(['/api/v1/health', '/api/v1/health/live'])(
    'exposes %s on the versioned API surface',
    async (path) => {
      const response = await request(app).get(path);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ status: 'ok' });
    },
  );
});
