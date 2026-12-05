import request from 'supertest';
import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { app } from '../../app';
import { assertTestDatabase, PASSWORD } from './helpers';

const uniqueEmail = () => `${randomUUID()}@itest.local`;

const register = (email: string) =>
  request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Hardening User', email, password: PASSWORD });

const login = (email: string, password = PASSWORD) =>
  request(app).post('/api/v1/auth/login').send({ email, password });

const refresh = (refreshToken: string) =>
  request(app).post('/api/v1/auth/refresh').send({ refreshToken });

const setCookies = (res: request.Response): string[] => {
  const header = res.headers['set-cookie'];
  if (Array.isArray(header)) return header;
  return typeof header === 'string' ? [header] : [];
};

const refreshCookie = (res: request.Response): string => {
  const cookie = setCookies(res).find((value) => value.startsWith('tf_refresh_token='));
  if (!cookie) throw new Error('refresh cookie was not set');
  return cookie;
};

/**
 * P3-1/P3-2: refresh tokens rotate on every use, logout revokes the presented
 * token, password changes revoke every session, replay kills the family, and
 * browsers receive the refresh token only as an HttpOnly/Secure/SameSite cookie.
 */
describe('refresh token rotation and revocation', () => {
  beforeAll(() => {
    assertTestDatabase();
  });

  it('sets a browser-safe refresh cookie on login and still returns body tokens', async () => {
    const email = uniqueEmail();
    await register(email);

    const res = await login(email);

    expect(res.status).toBe(200);
    expect(typeof res.body.data.tokens.accessToken).toBe('string');
    expect(typeof res.body.data.tokens.refreshToken).toBe('string');

    const cookie = refreshCookie(res);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/api/v1/auth');

    // The refresh token is never mirrored into a JS-readable cookie.
    expect(setCookies(res).some((value) => !value.trimStart().startsWith('tf_refresh_token='))).toBe(
      false,
    );
  });

  it('rotates the refresh token and rejects reuse of the old one', async () => {
    const email = uniqueEmail();
    await register(email);
    const first = await login(email);
    const original = first.body.data.tokens.refreshToken as string;

    const rotated = await refresh(original);
    expect(rotated.status).toBe(200);
    const next = rotated.body.data.refreshToken as string;
    expect(typeof rotated.body.data.accessToken).toBe('string');
    expect(next).not.toBe(original);

    // Replaying the old token must fail...
    const replay = await refresh(original);
    expect(replay.status).toBe(401);

    // ...and it revokes the whole family, including the token from the rotation.
    const afterReplay = await refresh(next);
    expect(afterReplay.status).toBe(401);
  });

  it('logout revokes the presented refresh token', async () => {
    const email = uniqueEmail();
    await register(email);
    const loggedIn = await login(email);
    const accessToken = loggedIn.body.data.tokens.accessToken as string;
    const refreshToken = loggedIn.body.data.tokens.refreshToken as string;

    const out = await request(app)
      .post('/api/v1/auth/logout')
      .set('authorization', `Bearer ${accessToken}`)
      .send({ refreshToken });
    expect(out.status).toBe(200);

    const reuse = await refresh(refreshToken);
    expect(reuse.status).toBe(401);
  });

  it('change-password revokes every refresh token for the user', async () => {
    const email = uniqueEmail();
    await register(email);
    const sessionA = await login(email);
    const sessionB = await login(email);
    const accessToken = sessionA.body.data.tokens.accessToken as string;

    const changed = await request(app)
      .post('/api/v1/auth/change-password')
      .set('authorization', `Bearer ${accessToken}`)
      .send({ currentPassword: PASSWORD, newPassword: 'NewPassword1' });
    expect(changed.status).toBe(200);

    expect((await refresh(sessionA.body.data.tokens.refreshToken)).status).toBe(401);
    expect((await refresh(sessionB.body.data.tokens.refreshToken)).status).toBe(401);

    // The new password is the only way back in.
    expect((await login(email, 'NewPassword1')).status).toBe(200);
    expect((await login(email, PASSWORD)).status).toBe(401);
  });

  it('accepts the refresh token from the HttpOnly cookie without a body', async () => {
    const email = uniqueEmail();
    await register(email);
    const loggedIn = await login(email);
    const cookie = refreshCookie(loggedIn).split(';')[0];

    const res = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);

    expect(res.status).toBe(200);
    expect(typeof res.body.data.accessToken).toBe('string');
    expect(typeof res.body.data.refreshToken).toBe('string');
  });

  it('rejects refresh when neither a body token nor a cookie is present', async () => {
    const res = await request(app).post('/api/v1/auth/refresh').send({});
    expect(res.status).toBe(401);
  });
});
