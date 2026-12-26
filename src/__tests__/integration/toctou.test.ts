import request from 'supertest';
import { describe, it, expect, beforeAll } from 'vitest';
import { app } from '../../app';
import { prisma } from '../../lib/prisma';
import * as taskService from '../../modules/task/task.service';
import { AuthorizationError, NotFoundError } from '../../shared/types/errors';
import {
  assertTestDatabase,
  createMember,
  createOrganization,
  createProject,
  createTask,
  getTask,
  registerAndLogin,
  TestUser,
  updateTask,
} from './helpers';

describe('task update TOCTOU guards', () => {
  let owner: TestUser;
  let org: string;
  let project: string;

  beforeAll(async () => {
    assertTestDatabase();
    owner = await registerAndLogin('TOCTOU Owner');
    org = await createOrganization(owner.token, `TOCTOU Org ${Date.now()}`);
    project = await createProject(owner.token, org, 'TOCTOU Project');
  });

  it('returns 409 STALE_VERSION without writing an audit row', async () => {
    const task = await createTask(owner.token, project, 'Stale Audit Task');

    const first = await updateTask(owner.token, task, { status: 'IN_PROGRESS', version: 1 });
    expect(first.status).toBe(200);
    const auditsAfterFirst = await prisma.activityLog.count({
      where: { entityType: 'task', entityId: task },
    });
    expect(auditsAfterFirst).toBeGreaterThanOrEqual(1);

    const stale = await updateTask(owner.token, task, { status: 'CANCELLED', version: 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('STALE_VERSION');

    const auditsAfterStale = await prisma.activityLog.count({
      where: { entityType: 'task', entityId: task },
    });
    expect(auditsAfterStale).toBe(auditsAfterFirst);

    const current = await getTask(owner.token, task);
    expect(current.status).toBe('IN_PROGRESS');
    expect(current.version).toBe(2);
  });

  it('prevents commit when membership is revoked mid-flight', async () => {
    const manager = await createMember(owner.token, org, 'MANAGER');
    const task = await createTask(owner.token, project, 'Revoked Membership Task');

    await prisma.membership.delete({
      where: {
        userId_organizationId: { userId: manager.id, organizationId: org },
      },
    });

    // Simulate a stale middleware snapshot still carrying MANAGER.
    await expect(
      taskService.updateTask(
        task,
        { userId: manager.id, role: 'MANAGER' },
        { title: 'late write', version: 1 },
      ),
    ).rejects.toBeInstanceOf(NotFoundError);

    const current = await getTask(owner.token, task);
    expect(current.title).toBe('Revoked Membership Task');
    expect(current.version).toBe(1);
    expect(
      await prisma.activityLog.count({ where: { entityType: 'task', entityId: task } }),
    ).toBe(0);
  });

  it('uses the re-read role inside the transaction (downgrade blocks assignment)', async () => {
    const actor = await createMember(owner.token, org, 'MANAGER');
    const assignee = await createMember(owner.token, org, 'MEMBER');
    const task = await createTask(owner.token, project, 'Downgraded Role Task');

    await prisma.membership.update({
      where: {
        userId_organizationId: { userId: actor.id, organizationId: org },
      },
      data: { role: 'MEMBER' },
    });

    await expect(
      taskService.updateTask(
        task,
        { userId: actor.id, role: 'MANAGER' },
        { assigneeId: assignee.id, version: 1 },
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    const current = await getTask(owner.token, task);
    expect(current.assigneeId).toBeNull();
    expect(current.version).toBe(1);
    expect(
      await prisma.activityLog.count({ where: { entityType: 'task', entityId: task } }),
    ).toBe(0);
  });

  it('still returns 403 for a member trying to assign through the API', async () => {
    const member = await createMember(owner.token, org, 'MEMBER');
    const assignee = await createMember(owner.token, org, 'MEMBER');
    const task = await createTask(owner.token, project, 'Member Assign Task');

    const res = await request(app)
      .patch(`/api/v1/tasks/${task}`)
      .set('authorization', `Bearer ${member.token}`)
      .send({ assigneeId: assignee.id, version: 1 });
    expect(res.status).toBe(403);
  });
});
