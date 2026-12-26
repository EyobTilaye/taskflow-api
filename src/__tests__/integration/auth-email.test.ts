import request from 'supertest';
import { describe, it, expect, beforeAll } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { app } from '../../app';
import { prisma } from '../../lib/prisma';
import { hashAuthToken } from '../../modules/auth/auth.service';
import { assertTestDatabase, PASSWORD } from './helpers';

const uniqueEmail = () => `${randomUUID()}@itest.local`;
const rawToken = () => randomBytes(32).toString('base64url');

const register = (email: string) =>
  request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Email Flow', email, password: PASSWORD });

const login = (email: string, password = PASSWORD) =>
  request(app).post('/api/v1/auth/login').send({ email, password });

const createToken = async (
  userId: string,
  type: 'VERIFY_EMAIL' | 'RESET_PASSWORD',
  opts: { expiresAt?: Date; token?: string } = {},
) => {
  const token = opts.token ?? rawToken();
  await prisma.authToken.create({
    data: {
      userId,
      type,
      tokenHash: hashAuthToken(token),
      expiresAt: opts.expiresAt ?? new Date(Date.now() + 60 * 60 * 1000),
    },
  });
  return token;
};

describe('auth email verification and password reset', () => {
  beforeAll(() => {
    assertTestDatabase();
  });

  it('creates a verification token on registration and confirms it once', async () => {
    const email = uniqueEmail();
    const res = await register(email);
    expect(res.status).toBe(201);

    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.isVerified).toBe(false);
    const issued = await prisma.authToken.findFirst({
      where: { userId: user.id, type: 'VERIFY_EMAIL', usedAt: null },
    });
    expect(issued).not.toBeNull();

    const token = await createToken(user.id, 'VERIFY_EMAIL');
    const confirmed = await request(app)
      .post('/api/v1/auth/verify-email/confirm')
      .send({ token });
    expect(confirmed.status).toBe(200);

    const verified = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(verified.isVerified).toBe(true);

    const reused = await request(app)
      .post('/api/v1/auth/verify-email/confirm')
      .send({ token });
    expect(reused.status).toBe(400);
    expect(reused.body.code).toBe('VALIDATION_ERROR');
  });

  it('rejects expired, used and wrong-type verification tokens', async () => {
    const email = uniqueEmail();
    await register(email);
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });

    const expired = await createToken(user.id, 'VERIFY_EMAIL', {
      expiresAt: new Date(Date.now() - 1000),
    });
    expect(
      (
        await request(app)
          .post('/api/v1/auth/verify-email/confirm')
          .send({ token: expired })
      ).status,
    ).toBe(400);

    const wrongType = await createToken(user.id, 'RESET_PASSWORD');
    expect(
      (
        await request(app)
          .post('/api/v1/auth/verify-email/confirm')
          .send({ token: wrongType })
      ).status,
    ).toBe(400);
  });

  it('returns the same generic response for verify-email requests (no enumeration)', async () => {
    const email = uniqueEmail();
    await register(email);
    const missing = uniqueEmail();

    const unknown = await request(app)
      .post('/api/v1/auth/verify-email/request')
      .send({ email: missing });
    const known = await request(app)
      .post('/api/v1/auth/verify-email/request')
      .send({ email });

    expect(unknown.status).toBe(200);
    expect(known.status).toBe(200);
    expect(unknown.body).toEqual({ ...known.body, timestamp: unknown.body.timestamp });
    expect(unknown.body.message).toBe(
      'If an account with that email exists, a verification email has been sent',
    );
  });

  it('returns the same generic response for forgot-password (no enumeration)', async () => {
    const email = uniqueEmail();
    await register(email);

    const unknown = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: uniqueEmail() });
    const known = await request(app).post('/api/v1/auth/forgot-password').send({ email });

    expect(unknown.status).toBe(200);
    expect(known.status).toBe(200);
    expect(unknown.body.message).toBe(known.body.message);

    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    const activeResets = await prisma.authToken.count({
      where: { userId: user.id, type: 'RESET_PASSWORD', usedAt: null },
    });
    expect(activeResets).toBe(1);
  });

  it('resets the password, revokes every session and burns the token', async () => {
    const email = uniqueEmail();
    await register(email);
    const session = await login(email);
    expect(session.status).toBe(200);
    const refreshToken = session.body.data.tokens.refreshToken as string;
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });

    const token = await createToken(user.id, 'RESET_PASSWORD');
    const reset = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, newPassword: 'NewPassword1' });
    expect(reset.status).toBe(200);

    expect((await login(email, PASSWORD)).status).toBe(401);
    expect((await login(email, 'NewPassword1')).status).toBe(200);
    expect(
      (
        await request(app)
          .post('/api/v1/auth/refresh')
          .send({ refreshToken })
      ).status,
    ).toBe(401);

    const reuse = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, newPassword: 'AnotherPassword1' });
    expect(reuse.status).toBe(400);
  });

  it('rejects an expired reset token', async () => {
    const email = uniqueEmail();
    await register(email);
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    const token = await createToken(user.id, 'RESET_PASSWORD', {
      expiresAt: new Date(Date.now() - 1000),
    });

    const res = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, newPassword: 'NewPassword1' });
    expect(res.status).toBe(400);
  });

  it('resets verification when the email changes and issues a new token', async () => {
    const email = uniqueEmail();
    await register(email);
    const user = await prisma.user.update({
      where: { email },
      data: { isVerified: true },
    });
    const session = await login(email);
    const accessToken = session.body.data.tokens.accessToken as string;

    const oldTokens = await prisma.authToken.count({
      where: { userId: user.id, type: 'VERIFY_EMAIL', usedAt: null },
    });
    const newEmail = uniqueEmail();
    const updated = await request(app)
      .patch('/api/v1/users/me')
      .set('authorization', `Bearer ${accessToken}`)
      .send({ email: newEmail });

    expect(updated.status).toBe(200);
    expect(updated.body.data.email).toBe(newEmail);
    expect(updated.body.data.isVerified).toBe(false);

    const newTokens = await prisma.authToken.count({
      where: { userId: user.id, type: 'VERIFY_EMAIL', usedAt: null },
    });
    expect(newTokens).toBe(1);
    expect(oldTokens).toBeLessThanOrEqual(2);
  });

  it('no longer exposes session-only POST /users/verify-email', async () => {
    const email = uniqueEmail();
    await register(email);
    const session = await login(email);

    const res = await request(app)
      .post('/api/v1/users/verify-email')
      .set('authorization', `Bearer ${session.body.data.tokens.accessToken}`);
    expect(res.status).toBe(404);
  });
});
