import request from 'supertest';
import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { app } from '../../app';
import { prisma } from '../../lib/prisma';
import {
  assertTestDatabase,
  createMember,
  createOrganization,
  createProject,
  createTask,
  getTask,
  registerAndLogin,
  TestUser,
} from './helpers';

const bearer = (user: TestUser) => `Bearer ${user.token}`;

const createLabel = (user: TestUser, organizationId: string, body: Record<string, unknown>) =>
  request(app)
    .post(`/api/v1/organizations/${organizationId}/labels`)
    .set('authorization', bearer(user))
    .send(body);

const listLabels = (user: TestUser, organizationId: string, query = '') =>
  request(app)
    .get(`/api/v1/organizations/${organizationId}/labels${query}`)
    .set('authorization', bearer(user));

const updateLabel = (user: TestUser, labelId: string, body: Record<string, unknown>) =>
  request(app)
    .patch(`/api/v1/labels/${labelId}`)
    .set('authorization', bearer(user))
    .send(body);

const deleteLabel = (user: TestUser, labelId: string) =>
  request(app).delete(`/api/v1/labels/${labelId}`).set('authorization', bearer(user));

const attachLabel = (user: TestUser, taskId: string, labelId: string) =>
  request(app)
    .post(`/api/v1/tasks/${taskId}/labels/${labelId}`)
    .set('authorization', bearer(user));

const detachLabel = (user: TestUser, taskId: string, labelId: string) =>
  request(app)
    .delete(`/api/v1/tasks/${taskId}/labels/${labelId}`)
    .set('authorization', bearer(user));

const listTasks = (user: TestUser, projectId: string, query = '') =>
  request(app)
    .get(`/api/v1/projects/${projectId}/tasks${query}`)
    .set('authorization', bearer(user));

const createComment = (user: TestUser, taskId: string, content: string) =>
  request(app)
    .post(`/api/v1/tasks/${taskId}/comments`)
    .set('authorization', bearer(user))
    .send({ content });

const deleteComment = (user: TestUser, commentId: string) =>
  request(app).delete(`/api/v1/comments/${commentId}`).set('authorization', bearer(user));

/**
 * Slice P2-10 acceptance: label CRUD, per-org uniqueness, soft delete and name
 * reuse, task attach/detach, filtering, task response projection, audit, and
 * tenant isolation.
 */
describe('labels', () => {
  let owner: TestUser;
  let admin: TestUser;
  let manager: TestUser;
  let member: TestUser;
  let guest: TestUser;
  let outsider: TestUser;
  let org: string;
  let project: string;
  let task: string;

  beforeAll(async () => {
    assertTestDatabase();
    owner = await registerAndLogin('Label Owner');
    org = await createOrganization(owner.token, `Labels Org ${Date.now()}`);
    project = await createProject(owner.token, org, 'Labels Project');
    task = await createTask(owner.token, project, 'Labels Task');

    admin = await createMember(owner.token, org, 'ADMIN');
    manager = await createMember(owner.token, org, 'MANAGER');
    member = await createMember(owner.token, org, 'MEMBER');
    guest = await createMember(owner.token, org, 'GUEST');
    outsider = await registerAndLogin('Label Outsider');
  });

  it('creates a label with a default color and validates input', async () => {
    const created = await createLabel(owner, org, { name: '  Bug  ' });

    expect(created.status).toBe(201);
    expect(created.headers.location).toBe(`/api/v1/labels/${created.body.data.id}`);
    expect(created.body.data).toMatchObject({
      organizationId: org,
      name: 'Bug',
      color: '#64748b',
    });

    const colored = await createLabel(admin, org, { name: 'Feature', color: '#22C55E' });
    expect(colored.status).toBe(201);
    expect(colored.body.data.color).toBe('#22C55E');

    const badColor = await createLabel(owner, org, { name: 'Bad Color', color: 'green' });
    expect(badColor.status).toBe(400);

    const blankName = await createLabel(owner, org, { name: '   ' });
    expect(blankName.status).toBe(400);

    const extraField = await createLabel(owner, org, { name: 'Extra', unknown: true });
    expect(extraField.status).toBe(400);
  });

  it('rejects duplicate live names case-insensitively per organization', async () => {
    expect((await createLabel(owner, org, { name: 'Duplicate' })).status).toBe(201);

    const lower = await createLabel(admin, org, { name: 'duplicate' });
    expect(lower.status).toBe(409);
    expect(lower.body.code).toBe('CONFLICT');

    expect((await createLabel(admin, org, { name: 'DUPLICATE' })).status).toBe(409);

    const otherOrg = await createOrganization(owner.token, `Labels Duplicate Org ${Date.now()}`);
    const other = await createLabel(owner, otherOrg, { name: 'duplicate' });
    expect(other.status).toBe(201);
    expect(other.body.data.organizationId).toBe(otherOrg);
  });

  it('lists labels with pagination, search, and a capped limit', async () => {
    const pageOrg = await createOrganization(owner.token, `Labels Page Org ${Date.now()}`);
    for (const name of ['Alpha', 'Beta', 'Gamma']) {
      expect((await createLabel(owner, pageOrg, { name })).status).toBe(201);
    }

    const first = await listLabels(owner, pageOrg, '?page=1&limit=2');
    expect(first.status).toBe(200);
    expect(first.body.data.items).toHaveLength(2);
    expect(first.body.data.pagination).toMatchObject({
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
      hasNext: true,
      hasPrev: false,
    });

    const second = await listLabels(owner, pageOrg, '?page=2&limit=2');
    expect(second.status).toBe(200);
    expect(second.body.data.items).toHaveLength(1);
    expect(second.body.data.pagination).toMatchObject({
      page: 2,
      hasNext: false,
      hasPrev: true,
    });

    const search = await listLabels(owner, pageOrg, '?search=amm');
    expect(search.status).toBe(200);
    expect((search.body.data.items as Array<{ name: string }>).map((item) => item.name)).toEqual([
      'Gamma',
    ]);

    expect((await listLabels(owner, pageOrg, '?limit=101')).status).toBe(400);
    expect((await listLabels(guest, pageOrg)).status).toBe(404); // guest is not in pageOrg
  });

  it('updates a label and rejects duplicate renames and empty patches', async () => {
    const created = await createLabel(owner, org, { name: 'Update Me' });
    expect(created.status).toBe(201);
    const labelId = created.body.data.id as string;

    expect((await createLabel(owner, org, { name: 'Taken' })).status).toBe(201);

    const updated = await updateLabel(manager, labelId, { name: 'Updated', color: '#123abc' });
    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({ id: labelId, name: 'Updated', color: '#123abc' });

    const duplicateRename = await updateLabel(owner, labelId, { name: 'taken' });
    expect(duplicateRename.status).toBe(409);

    expect((await updateLabel(owner, labelId, {})).status).toBe(400);
    expect((await updateLabel(owner, labelId, { color: 'nope' })).status).toBe(400);
    expect((await updateLabel(owner, randomUUID(), { name: 'Ghost' })).status).toBe(404);
  });

  it('soft deletes a label, hides it, and releases its name', async () => {
    const created = await createLabel(owner, org, { name: 'Reusable' });
    expect(created.status).toBe(201);
    const labelId = created.body.data.id as string;

    expect((await deleteLabel(admin, labelId)).status).toBe(204);

    const list = await listLabels(owner, org, '?search=Reusable');
    expect(list.status).toBe(200);
    expect(list.body.data.items).toHaveLength(0);

    expect((await updateLabel(owner, labelId, { name: 'Zombie' })).status).toBe(404);
    expect((await deleteLabel(owner, labelId)).status).toBe(404);

    const recreated = await createLabel(manager, org, { name: 'Reusable' });
    expect(recreated.status).toBe(201);
    expect(recreated.body.data.id).not.toBe(labelId);
  });

  it('attaches and detaches labels idempotently', async () => {
    const label = await createLabel(owner, org, { name: 'Attachable' });
    expect(label.status).toBe(201);
    const labelId = label.body.data.id as string;
    const attachTask = await createTask(owner.token, project, 'Attach Task');

    const first = await attachLabel(member, attachTask, labelId);
    expect(first.status).toBe(200);
    expect((await attachLabel(member, attachTask, labelId)).status).toBe(200);

    const withLabel = await getTask(owner.token, attachTask);
    expect(withLabel.labels).toEqual([{ id: labelId, name: 'Attachable', color: '#64748b' }]);
    expect(
      await prisma.taskLabel.count({ where: { taskId: attachTask, labelId } }),
    ).toBe(1);

    expect((await detachLabel(member, attachTask, labelId)).status).toBe(200);
    expect((await detachLabel(member, attachTask, labelId)).status).toBe(200);

    const withoutLabel = await getTask(owner.token, attachTask);
    expect(withoutLabel.labels).toEqual([]);
    expect(await prisma.taskLabel.count({ where: { taskId: attachTask, labelId } })).toBe(0);

    expect((await attachLabel(owner, attachTask, randomUUID())).status).toBe(404);

    const otherOrg = await createOrganization(owner.token, `Labels Foreign Org ${Date.now()}`);
    const foreign = await createLabel(owner, otherOrg, { name: 'Foreign' });
    expect(foreign.status).toBe(201);
    expect((await attachLabel(owner, attachTask, foreign.body.data.id)).status).toBe(404);
  });

  it('filters tasks by label with correct pagination', async () => {
    const filterOrg = await createOrganization(owner.token, `Labels Filter Org ${Date.now()}`);
    const filterProject = await createProject(owner.token, filterOrg, 'Filter Project');

    const target = await createLabel(owner, filterOrg, { name: 'Target' });
    const other = await createLabel(owner, filterOrg, { name: 'Other' });
    expect(target.status).toBe(201);
    expect(other.status).toBe(201);
    const targetId = target.body.data.id as string;

    const taskOne = await createTask(owner.token, filterProject, 'Filter One');
    const taskTwo = await createTask(owner.token, filterProject, 'Filter Two');
    const taskThree = await createTask(owner.token, filterProject, 'Filter Three');

    expect((await attachLabel(owner, taskOne, targetId)).status).toBe(200);
    expect((await attachLabel(owner, taskTwo, targetId)).status).toBe(200);
    expect((await attachLabel(owner, taskThree, other.body.data.id)).status).toBe(200);

    const filtered = await listTasks(owner, filterProject, `?labelId=${targetId}`);
    expect(filtered.status).toBe(200);
    expect(filtered.body.data.pagination).toMatchObject({
      page: 1,
      limit: 10,
      total: 2,
      totalPages: 1,
      hasNext: false,
    });
    expect(
      (filtered.body.data.items as Array<{ id: string }>).map((item) => item.id).sort(),
    ).toEqual([taskOne, taskTwo].sort());

    const pageOne = await listTasks(owner, filterProject, `?labelId=${targetId}&page=1&limit=1`);
    expect(pageOne.status).toBe(200);
    expect(pageOne.body.data.items).toHaveLength(1);
    expect(pageOne.body.data.pagination).toMatchObject({
      total: 2,
      totalPages: 2,
      hasNext: true,
      hasPrev: false,
    });

    const pageTwo = await listTasks(owner, filterProject, `?labelId=${targetId}&page=2&limit=1`);
    expect(pageTwo.status).toBe(200);
    expect(pageTwo.body.data.items).toHaveLength(1);
    expect(pageTwo.body.data.pagination).toMatchObject({
      page: 2,
      hasNext: false,
      hasPrev: true,
    });

    const unmatched = await listTasks(owner, filterProject, `?labelId=${randomUUID()}`);
    expect(unmatched.status).toBe(200);
    expect(unmatched.body.data.items).toHaveLength(0);
  });

  it('includes labels and a live comment count on task responses', async () => {
    const responseTask = await createTask(owner.token, project, 'Response Task');
    const label = await createLabel(owner, org, { name: 'Response Label', color: '#abcdef' });
    expect(label.status).toBe(201);
    const labelId = label.body.data.id as string;

    expect((await attachLabel(owner, responseTask, labelId)).status).toBe(200);

    const firstComment = await createComment(owner, responseTask, 'keep me');
    const secondComment = await createComment(owner, responseTask, 'delete me');
    expect(firstComment.status).toBe(201);
    expect(secondComment.status).toBe(201);
    expect((await deleteComment(owner, secondComment.body.data.id)).status).toBe(204);

    const fetched = await getTask(owner.token, responseTask);
    expect(fetched.labels).toEqual([{ id: labelId, name: 'Response Label', color: '#abcdef' }]);
    expect(fetched.commentCount).toBe(1);

    const listed = await listTasks(owner, project, '?search=Response Task');
    expect(listed.status).toBe(200);
    const item = (listed.body.data.items as Array<{ id: string }>).find(
      (candidate) => candidate.id === responseTask,
    ) as { labels: unknown; commentCount: number } | undefined;
    expect(item).toBeDefined();
    expect(item?.labels).toEqual([
      { id: labelId, name: 'Response Label', color: '#abcdef' },
    ]);
    expect(item?.commentCount).toBe(1);
  });

  it('writes exactly one audit row per label mutation and per link change', async () => {
    const auditOrg = await createOrganization(owner.token, `Labels Audit Org ${Date.now()}`);
    const auditProject = await createProject(owner.token, auditOrg, 'Audit Project');
    const auditTask = await createTask(owner.token, auditProject, 'Audit Task');

    const created = await createLabel(owner, auditOrg, { name: 'Audited', color: '#112233' });
    expect(created.status).toBe(201);
    const labelId = created.body.data.id as string;

    const createdRow = await prisma.activityLog.findFirst({
      where: {
        organizationId: auditOrg,
        entityType: 'label',
        entityId: labelId,
        action: 'label.created',
      },
    });
    expect(createdRow?.actorId).toBe(owner.id);
    expect(createdRow?.metadata).toEqual({ name: 'Audited', color: '#112233' });

    expect((await updateLabel(owner, labelId, { name: 'Audited Renamed' })).status).toBe(200);
    const updatedRow = await prisma.activityLog.findFirst({
      where: {
        organizationId: auditOrg,
        entityType: 'label',
        entityId: labelId,
        action: 'label.updated',
      },
    });
    expect(updatedRow?.metadata).toEqual({ changes: ['name'] });

    expect((await attachLabel(owner, auditTask, labelId)).status).toBe(200);
    expect((await attachLabel(owner, auditTask, labelId)).status).toBe(200);

    const addedRows = await prisma.activityLog.findMany({
      where: {
        organizationId: auditOrg,
        entityType: 'task',
        entityId: auditTask,
        action: 'task.label_added',
      },
    });
    expect(addedRows).toHaveLength(1);
    expect(addedRows[0].metadata).toEqual({ labelId });

    expect((await detachLabel(owner, auditTask, labelId)).status).toBe(200);
    expect((await detachLabel(owner, auditTask, labelId)).status).toBe(200);

    const removedRows = await prisma.activityLog.findMany({
      where: {
        organizationId: auditOrg,
        entityType: 'task',
        entityId: auditTask,
        action: 'task.label_removed',
      },
    });
    expect(removedRows).toHaveLength(1);
    expect(removedRows[0].metadata).toEqual({ labelId });

    expect((await deleteLabel(owner, labelId)).status).toBe(204);
    const deletedRow = await prisma.activityLog.findFirst({
      where: {
        organizationId: auditOrg,
        entityType: 'label',
        entityId: labelId,
        action: 'label.deleted',
      },
    });
    expect(deletedRow?.metadata).toEqual({ name: 'Audited Renamed' });

    expect((await createLabel(owner, auditOrg, { name: 'Live' })).status).toBe(201);
    const beforeReject = await prisma.activityLog.count({ where: { organizationId: auditOrg } });
    expect((await createLabel(owner, auditOrg, { name: 'live' })).status).toBe(409);
    expect(await prisma.activityLog.count({ where: { organizationId: auditOrg } })).toBe(
      beforeReject,
    );
  });

  it('returns 404 for unknown labels and non-members', async () => {
    const label = await createLabel(owner, org, { name: 'Tenant Scoped' });
    expect(label.status).toBe(201);
    const labelId = label.body.data.id as string;
    const unknown = randomUUID();

    expect((await updateLabel(owner, unknown, { name: 'Nope' })).status).toBe(404);
    expect((await deleteLabel(owner, unknown)).status).toBe(404);

    expect((await listLabels(outsider, org)).status).toBe(404);
    expect((await createLabel(outsider, org, { name: 'Intruder' })).status).toBe(404);
    expect((await updateLabel(outsider, labelId, { name: 'Stolen' })).status).toBe(404);
    expect((await deleteLabel(outsider, labelId)).status).toBe(404);
    expect((await attachLabel(outsider, task, labelId)).status).toBe(404);
    expect((await detachLabel(outsider, task, labelId)).status).toBe(404);
  });
});
