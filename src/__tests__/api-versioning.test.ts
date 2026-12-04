import request from 'supertest';
import { describe, it, expect } from 'vitest';
import { app } from '../app';

/**
 * P1-1: every module lives under /api/v1. The old unversioned paths must not
 * fall through to a module router (the broad `/api` mount that used to turn a
 * missing route into a 401).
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
});
