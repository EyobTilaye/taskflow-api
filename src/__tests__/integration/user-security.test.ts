import request from 'supertest';
import { describe, it, expect, beforeAll } from 'vitest';
import { app } from '../../app';
import { assertTestDatabase, registerAndLogin, TestUser } from './helpers';

/**
 * P0 user-module hardening:
 * - no public user reader and no global user list
 * - self-service routes resolve the caller from the token, never the URL
 * - privilege-bearing fields are rejected by the update schema
 */
describe('user module security', () => {
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    assertTestDatabase();
    alice = await registerAndLogin('Alice Secure');
    bob = await registerAndLogin('Bob Secure');
  });

  it('requires authentication for every self-service user route', async () => {
    const requests = [
      request(app).get('/api/v1/users/me'),
      request(app).patch('/api/v1/users/me').send({ name: 'Anonymous' }),
      request(app).delete('/api/v1/users/me'),
      request(app).patch('/api/v1/users/me/avatar').send({ avatar: null }),
    ];

    for (const res of await Promise.all(requests)) {
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    }
  });

  it('removes the public user reader and the global user list', async () => {
    const byId = await request(app)
      .get(`/api/v1/users/${alice.id}`)
      .set('authorization', `Bearer ${bob.token}`);
    expect(byId.status).toBe(404);

    const list = await request(app)
      .get('/api/v1/users')
      .set('authorization', `Bearer ${bob.token}`);
    expect(list.status).toBe(404);
  });

  it('removes the id-based update and delete variants', async () => {
    const update = await request(app)
      .put(`/api/v1/users/${bob.id}`)
      .set('authorization', `Bearer ${bob.token}`)
      .send({ name: 'Renamed Bob' });
    expect(update.status).toBe(404);

    const remove = await request(app)
      .delete(`/api/v1/users/${bob.id}`)
      .set('authorization', `Bearer ${bob.token}`);
    expect(remove.status).toBe(404);
  });

  it('returns only the caller from GET /users/me', async () => {
    const res = await request(app)
      .get('/api/v1/users/me')
      .set('authorization', `Bearer ${alice.token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(alice.id);
    expect(res.body.data.email).toBe(alice.email);
  });

  it('rejects isVerified and password on the user update endpoint', async () => {
    const verify = await request(app)
      .patch('/api/v1/users/me')
      .set('authorization', `Bearer ${alice.token}`)
      .send({ isVerified: true });
    expect(verify.status).toBe(400);

    const password = await request(app)
      .patch('/api/v1/users/me')
      .set('authorization', `Bearer ${alice.token}`)
      .send({ password: 'AnotherPassword1' });
    expect(password.status).toBe(400);
  });

  it('allows the caller to update their own profile fields', async () => {
    const res = await request(app)
      .patch('/api/v1/users/me')
      .set('authorization', `Bearer ${alice.token}`)
      .send({ name: 'Alice Updated' });

    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(alice.id);
    expect(res.body.data.name).toBe('Alice Updated');
  });
});
