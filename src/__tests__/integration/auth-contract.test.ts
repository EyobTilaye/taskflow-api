import request from 'supertest';
import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { app } from '../../app';
import { assertTestDatabase, PASSWORD } from './helpers';

/**
 * Option A auth contract:
 * - registration creates an account but never mints tokens
 * - POST /api/v1/auth/login is the single token-issuing endpoint
 * - the legacy POST /api/v1/users/login endpoint is gone
 */
const uniqueEmail = () => `${randomUUID()}@itest.local`;

const register = (email: string, name = 'Contract User') =>
  request(app).post('/api/v1/users/register').send({ name, email, password: PASSWORD });

const login = (email: string, password = PASSWORD) =>
  request(app).post('/api/v1/auth/login').send({ email, password });

describe('auth contract', () => {
  beforeAll(() => {
    assertTestDatabase();
  });

  it('register creates the account but never returns tokens', async () => {
    const email = uniqueEmail();
    const res = await register(email);

    expect(res.status).toBe(201);
    expect(res.body.data.email).toBe(email);
    expect(res.body.data.isVerified).toBe(false);
    expect(res.body.data.password).toBeUndefined();
    expect(res.body.data.tokens).toBeUndefined();
    expect(res.body.data.accessToken).toBeUndefined();
    expect(res.body.data.refreshToken).toBeUndefined();
  });

  it('removed the legacy /api/users/login endpoint', async () => {
    const res = await request(app)
      .post('/api/users/login')
      .send({ email: uniqueEmail(), password: PASSWORD });

    expect(res.status).toBe(404);
  });

  it('auth/login is the single token-issuing endpoint', async () => {
    const email = uniqueEmail();
    await register(email);

    const res = await login(email);

    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe(email);
    expect(typeof res.body.data.tokens.accessToken).toBe('string');
    expect(typeof res.body.data.tokens.refreshToken).toBe('string');
  });

  it('login is case-insensitive on email', async () => {
    const email = uniqueEmail();
    await register(email);

    const res = await login(email.toUpperCase());

    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe(email);
  });

  it('refresh exchanges a refresh token for a new access token', async () => {
    const email = uniqueEmail();
    await register(email);
    const loggedIn = await login(email);

    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: loggedIn.body.data.tokens.refreshToken });

    expect(res.status).toBe(200);
    expect(typeof res.body.data.accessToken).toBe('string');
  });

  it('rejects bad credentials with a generic 401', async () => {
    const email = uniqueEmail();
    await register(email);

    const res = await login(email, 'WrongPassword1');

    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Invalid email or password');
  });

  it('rejects duplicate registration with 409', async () => {
    const email = uniqueEmail();
    await register(email);

    const res = await register(email);

    expect(res.status).toBe(409);
  });
});
