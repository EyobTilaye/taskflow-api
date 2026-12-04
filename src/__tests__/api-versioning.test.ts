import request from 'supertest';
import { describe, it, expect } from 'vitest';
import { app } from '../app';

/**
 * P1-1/P1-2/P1-3: every module lives under /api/v1 on a distinct resource
 * prefix. Old unversioned paths and the singular organization prefix must not
 * fall through to a module router, and an unmatched v1 path must stay a 404
 * instead of being intercepted by blanket authentication.
 */
describe('API versioning', () => {
  it('does not serve the unversioned API surface', async () => {
    const responses = await Promise.all([
      request(app).post('/api/auth/login').send({ email: 'x@example.com', password: 'Password1' }),
      request(app).get('/api/users/me'),
      request(app).get('/api/organization'),
      request(app).get('/api/projects/unknown'),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(404);
    }
  });

  it('uses the plural organizations prefix', async () => {
    const singular = await request(app).get('/api/v1/organization');
    expect(singular.status).toBe(404);
  });

  it('does not let module auth intercept unmatched v1 paths', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
  });
});
