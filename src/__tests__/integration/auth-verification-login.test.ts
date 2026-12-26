import request from 'supertest';
import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';

const PASSWORD = 'Password1';

// Must be set before the app/config module graph is imported in this isolated
// test file so login enforces email verification.
process.env.REQUIRE_EMAIL_VERIFICATION = 'true';

let app: (typeof import('../../app.js'))['app'];

describe('login requires a verified email when enabled', () => {
  beforeAll(async () => {
    const helpers = await import('./helpers.js');
    helpers.assertTestDatabase();
    ({ app } = await import('../../app.js'));
  });

  it('rejects an unverified account after a correct password', async () => {
    const email = `${randomUUID()}@itest.local`;
    const registered = await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'Unverified User', email, password: PASSWORD });
    expect(registered.status).toBe(201);

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('Email address is not verified');
  });
});
