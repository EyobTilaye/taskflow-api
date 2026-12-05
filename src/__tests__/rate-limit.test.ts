import request from 'supertest';
import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { app } from '../app';

/**
 * P3-3: auth endpoints return 429 with `code: "RATE_LIMITED"`.
 *
 * The limiter reads its configured max per request, so lowering the env var
 * here affects this suite only (Vitest isolates test files).
 */
process.env.RATE_LIMIT_LOGIN_MAX = '2';
process.env.RATE_LIMIT_REGISTER_MAX = '1000';

describe('rate limiting', () => {
  const email = `${randomUUID()}@itest.local`;

  beforeAll(async () => {
    const registered = await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'Rate Limited User', email, password: 'Password1' });
    expect(registered.status).toBe(201);
  });

  it('returns 429 with a machine-readable code after too many login attempts', async () => {
    const attempt = () =>
      request(app)
        .post('/api/v1/auth/login')
        .send({ email, password: 'WrongPassword1' });

    const first = await attempt();
    const second = await attempt();
    const third = await attempt();

    expect(first.status).toBe(401);
    expect(second.status).toBe(401);
    expect(third.status).toBe(429);
    expect(third.body.success).toBe(false);
    expect(third.body.code).toBe('RATE_LIMITED');
    expect(third.headers['ratelimit-policy']).toBeDefined();
  });
});
