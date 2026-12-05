import request from 'supertest';
import { describe, it, expect, beforeAll } from 'vitest';
import { app } from '../../app';
import { prisma } from '../../lib/prisma';
import * as taskRepository from '../../modules/task/task.repository';
import * as activityRepository from '../../modules/activity/activity.repository';
import {
  assertTestDatabase,
  createOrganization,
  createProject,
  createTask,
  getActivity,
  getTask,
  registerAndLogin,
  TestUser,
  updateTask,
} from './helpers';

/**
 * Slice 4 acceptance: every meaningful task change writes exactly one
 * ActivityLog row atomically with the mutation; logs are immutable.
 */
describe('atomic audit logging', () => {
  let owner: TestUser;
  let org: string;
  let task: string;

  beforeAll(async () => {
    assertTestDatabase();
    owner = await registerAndLogin('Audit Owner');
    org = await createOrganization(owner.token, `Audit Org ${Date.now()}`);
    const project = await createProject(owner.token, org, 'Audit Project');
    task = await createTask(owner.token, project, 'Audit Task');
  });

  it('starts with no activity', async () => {
    const activity = await getActivity(owner.token, org);
    expect(activity.pagination.total).toBe(0);
  });

  it('writes exactly one log with before/after metadata for a status change', async () => {
    const changed = await updateTask(owner.token, task, { status: 'IN_PROGRESS', version: 1 });
    expect(changed.status).toBe(200);

    const activity = await getActivity(owner.token, org);
    expect(activity.pagination.total).toBe(1);
    expect(activity.items).toHaveLength(1);

    const entry = activity.items[0];
    expect(entry.action).toBe('task.status_changed');
    expect(entry.entityType).toBe('task');
    expect(entry.entityId).toBe(task);
    expect(entry.metadata).toEqual({ from: 'TODO', to: 'IN_PROGRESS' });
    expect(entry.actor?.email).toBe(owner.email);
  });

  it('writes no log when the update is rejected (stale 409)', async () => {
    const changed = await updateTask(owner.token, task, { title: 'stale', version: 1 });
    expect(changed.status).toBe(409);
    expect(changed.body.code).toBe('STALE_VERSION');
    expect(changed.body.details?.currentVersion).toBe(2);

    const activity = await getActivity(owner.token, org);
    expect(activity.pagination.total).toBe(1);
  });

  it('writes no log for a rejected status transition (400)', async () => {
    const current = await getTask(owner.token, task);
    const res = await updateTask(owner.token, task, { status: 'DONE', version: current.version });
    expect(res.status).toBe(400);

    const activity = await getActivity(owner.token, org);
    expect(activity.pagination.total).toBe(1);
  });

  it('writes one log per meaningful diff in a single update', async () => {
    const current = await getTask(owner.token, task);
    const changed = await updateTask(owner.token, task, {
      priority: 'HIGH',
      dueDate: '2027-06-01T00:00:00.000Z',
      version: current.version,
    });
    expect(changed.status).toBe(200);

    const activity = await getActivity(owner.token, org);
    expect(activity.pagination.total).toBe(3);
    const actions = activity.items.map((e) => e.action).sort();
    expect(actions).toEqual(['task.due_date_changed', 'task.priority_changed', 'task.status_changed']);

    const due = activity.items.find((e) => e.action === 'task.due_date_changed');
    expect(due?.metadata).toEqual({ from: null, to: '2027-06-01T00:00:00.000Z' });
  });

  it('records an assignment', async () => {
    const current = await getTask(owner.token, task);
    const res = await updateTask(owner.token, task, {
      assigneeId: owner.id,
      version: current.version,
    });
    expect(res.status).toBe(200);

    const activity = await getActivity(owner.token, org);
    expect(activity.pagination.total).toBe(4);
    const assigned = activity.items.find((e) => e.action === 'task.assigned');
    expect(assigned).toBeDefined();
    expect(assigned?.metadata).toEqual({ from: null, to: owner.id });
  });

  it('rolls back both the task change and its log when the transaction fails', async () => {
    const beforeTask = await prisma.task.findUnique({ where: { id: task } });
    const beforeActivity = await getActivity(owner.token, org);

    await expect(
      prisma.$transaction(async (tx) => {
        await taskRepository.updateWithVersion(tx, task, beforeTask!.version, {
          priority: 'URGENT',
        });
        // Foreign-key violation forces the transaction to fail after the update.
        await activityRepository.record(tx, {
          organizationId: org,
          actorId: '00000000-0000-0000-0000-000000000000',
          entityType: 'task',
          entityId: task,
          action: 'task.priority_changed',
          metadata: { from: 'HIGH', to: 'URGENT' },
        });
      }),
    ).rejects.toThrow();

    const afterTask = await prisma.task.findUnique({ where: { id: task } });
    expect(afterTask?.version).toBe(beforeTask?.version);
    expect(afterTask?.priority).toBe(beforeTask?.priority);

    const afterActivity = await getActivity(owner.token, org);
    expect(afterActivity.pagination.total).toBe(beforeActivity.pagination.total);
  });

  it('records deletion in the same transaction as the soft delete', async () => {
    const before = await getActivity(owner.token, org);
    const del = await request(app)
      .delete(`/api/v1/tasks/${task}`)
      .set('authorization', `Bearer ${owner.token}`);
    expect(del.status).toBe(204);

    const after = await getActivity(owner.token, org);
    expect(after.pagination.total - before.pagination.total).toBe(1);

    const gone = await request(app)
      .get(`/api/v1/tasks/${task}`)
      .set('authorization', `Bearer ${owner.token}`);
    expect(gone.status).toBe(404);

    const activity = await getActivity(owner.token, org);
    const deleted = activity.items.find((e) => e.action === 'task.deleted');
    expect(deleted).toBeDefined();
    expect(deleted?.entityId).toBe(task);
  });

  it('exposes no mutation endpoints for activity logs', async () => {
    const put = await request(app)
      .put(`/api/v1/organizations/${org}/activity`)
      .set('authorization', `Bearer ${owner.token}`)
      .send({ action: 'forged' });
    expect(put.status).toBe(404);

    const del = await request(app)
      .delete(`/api/v1/organizations/${org}/activity`)
      .set('authorization', `Bearer ${owner.token}`);
    expect(del.status).toBe(404);

    const post = await request(app)
      .post(`/api/v1/organizations/${org}/activity`)
      .set('authorization', `Bearer ${owner.token}`)
      .send({ action: 'forged' });
    expect(post.status).toBe(404);
  });
});
