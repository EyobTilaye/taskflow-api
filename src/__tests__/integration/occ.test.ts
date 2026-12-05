import request from 'supertest';
import { describe, it, expect, beforeAll } from 'vitest';
import { app } from '../../app';
import {
  assertTestDatabase,
  createOrganization,
  createProject,
  createTask,
  getTask,
  registerAndLogin,
  TestUser,
  updateTask,
} from './helpers';

/**
 * Slice 3 acceptance: stale writes are rejected with 409, missing version
 * with 400, and a stale version never overwrites newer data.
 */
describe('optimistic concurrency', () => {
  let user: TestUser;
  let task: string;

  beforeAll(async () => {
    assertTestDatabase();
    user = await registerAndLogin('OCC User');
    const org = await createOrganization(user.token, `OCC Org ${Date.now()}`);
    const project = await createProject(user.token, org, 'OCC Project');
    task = await createTask(user.token, project, 'OCC Task');
  });

  it('GET returns the current version', async () => {
    const current = await getTask(user.token, task);
    expect(current.version).toBe(1);
  });

  it('rejects an update without version with 400', async () => {
    const res = await updateTask(user.token, task, { title: 'no version here' });
    expect(res.status).toBe(400);
    expect(res.body.errors.some((e: { field: string }) => e.field === 'version')).toBe(true);
    // untouched
    const current = await getTask(user.token, task);
    expect(current.title).toBe('OCC Task');
    expect(current.version).toBe(1);
  });

  it('applies an update with the correct version and increments it', async () => {
    const res = await updateTask(user.token, task, { title: 'first write', version: 1 });
    expect(res.status).toBe(200);
    expect(res.body.data.version).toBe(2);
    expect(res.body.data.title).toBe('first write');
  });

  it('rejects a stale version with 409 and does not overwrite', async () => {
    const res = await updateTask(user.token, task, { title: 'stale write', version: 1 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('STALE_VERSION');
    expect(res.body.details?.currentVersion).toBe(2);

    const current = await getTask(user.token, task);
    expect(current.title).toBe('first write');
    expect(current.version).toBe(2);
  });

  it('parallel updates with the same version: exactly one wins, no lost update', async () => {
    const [a, b] = await Promise.all([
      updateTask(user.token, task, { title: 'writer A', version: 2 }),
      updateTask(user.token, task, { title: 'writer B', version: 2 }),
    ]);

    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 409]);

    const current = await getTask(user.token, task);
    expect(current.version).toBe(3);

    const winner = a.status === 200 ? a : b;
    expect(current.title).toBe(winner.body.data.title);
  });

  it('PUT is not allowed (P2-1: only PATCH for partial updates)', async () => {
    const res = await request(app)
      .put(`/api/v1/tasks/${task}`)
      .set('authorization', `Bearer ${user.token}`)
      .send({ title: 'put attempt', version: 1 });
    expect([404, 405]).toContain(res.status);
  });
});
