import request from 'supertest';
import { describe, it, expect } from 'vitest';
import { app } from '../app';

/**
 * P1-6: health intentionally returns a raw `{ status: 'ok' }` body instead of
 * the API envelope so orchestrators can probe it directly. The root aliases
 * and the versioned mount expose the same liveness/readiness checks.
 */
describe('Health module', () => {
  it.each(['/health', '/health/live', '/health/ready'])(
    'keeps the root alias %s',
    async (path) => {
      const response = await request(app).get(path);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ status: 'ok' });
    },
  );

  it.each(['/api/v1/health', '/api/v1/health/live', '/api/v1/health/ready'])(
    'exposes %s on the versioned API surface',
    async (path) => {
      const response = await request(app).get(path);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ status: 'ok' });
    },
  );
});
