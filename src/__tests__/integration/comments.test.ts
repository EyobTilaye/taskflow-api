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
  registerAndLogin,
  TestUser,
} from './helpers';

const bearer = (user: TestUser) => `Bearer ${user.token}`;

const createComment = (user: TestUser, taskId: string, content: string) =>
  request(app)
    .post(`/api/v1/tasks/${taskId}/comments`)
    .set('authorization', bearer(user))
    .send({ content });

const listComments = (user: TestUser, taskId: string, query = '') =>
  request(app)
    .get(`/api/v1/tasks/${taskId}/comments${query}`)
    .set('authorization', bearer(user));

const updateComment = (user: TestUser, commentId: string, content: string) =>
  request(app)
    .patch(`/api/v1/comments/${commentId}`)
    .set('authorization', bearer(user))
    .send({ content });

const deleteComment = (user: TestUser, commentId: string) =>
  request(app).delete(`/api/v1/comments/${commentId}`).set('authorization', bearer(user));

/**
 * Slice P2-5 acceptance: comment CRUD, pagination, author/moderator rules,
 * soft delete, audit, and cross-tenant denial.
 */
describe('comments', () => {
  let owner: TestUser;
  let admin: TestUser;
  let member: TestUser;
  let member2: TestUser;
  let guest: TestUser;
  let outsider: TestUser;
  let org: string;
  let project: string;
  let task: string;

  beforeAll(async () => {
    assertTestDatabase();
    owner = await registerAndLogin('Comment Owner');
    org = await createOrganization(owner.token, `Comments Org ${Date.now()}`);
    project = await createProject(owner.token, org, 'Comments Project');
    task = await createTask(owner.token, project, 'Comments Task');

    admin = await createMember(owner.token, org, 'ADMIN');
    member = await createMember(owner.token, org, 'MEMBER');
    member2 = await createMember(owner.token, org, 'MEMBER');
    guest = await createMember(owner.token, org, 'GUEST');
    outsider = await registerAndLogin('Comment Outsider');
  });

  it('creates a comment and returns its author', async () => {
    const res = await createComment(member, task, 'First comment');

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      taskId: task,
      authorId: member.id,
      content: 'First comment',
      author: { id: member.id, email: member.email },
    });
  });

  it('lists comments with the pagination envelope', async () => {
    const paginationTask = await createTask(owner.token, project, 'Pagination Task');
    for (const content of ['one', 'two', 'three']) {
      const created = await createComment(member, paginationTask, content);
      expect(created.status).toBe(201);
    }

    const first = await listComments(guest, paginationTask, '?page=1&limit=2');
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
    for (const item of first.body.data.items) {
      expect(item.author).toMatchObject({ id: member.id, email: member.email });
    }

    const second = await listComments(guest, paginationTask, '?page=2&limit=2');
    expect(second.status).toBe(200);
    expect(second.body.data.items).toHaveLength(1);
    expect(second.body.data.pagination).toMatchObject({
      page: 2,
      hasNext: false,
      hasPrev: true,
    });
  });

  it('lets a guest read but not create, edit, or delete comments', async () => {
    const created = await createComment(owner, task, 'Guest read target');
    expect(created.status).toBe(201);
    const commentId = created.body.data.id as string;

    const list = await listComments(guest, task);
    expect(list.status).toBe(200);

    const create = await createComment(guest, task, 'guest comment');
    expect(create.status).toBe(403);

    const edit = await updateComment(guest, commentId, 'guest edit');
    expect(edit.status).toBe(403);

    const remove = await deleteComment(guest, commentId);
    expect(remove.status).toBe(403);
  });

  it('lets an author edit and soft delete their own comment', async () => {
    const created = await createComment(member, task, 'Original');
    expect(created.status).toBe(201);
    const commentId = created.body.data.id as string;

    const edited = await updateComment(member, commentId, 'Edited');
    expect(edited.status).toBe(200);
    expect(edited.body.data.content).toBe('Edited');

    const visible = await listComments(member, task);
    expect(
      visible.body.data.items.some(
        (c: { id: string; content: string }) => c.id === commentId && c.content === 'Edited',
      ),
    ).toBe(true);

    const removed = await deleteComment(member, commentId);
    expect(removed.status).toBe(204);

    const after = await listComments(member, task);
    expect(after.body.data.items.some((c: { id: string }) => c.id === commentId)).toBe(false);

    const patchDeleted = await updateComment(member, commentId, 'again');
    expect(patchDeleted.status).toBe(404);

    const deleteDeleted = await deleteComment(member, commentId);
    expect(deleteDeleted.status).toBe(404);
  });

  it('forbids another member from editing or deleting a comment they do not own', async () => {
    const created = await createComment(member, task, 'Owned by member');
    expect(created.status).toBe(201);
    const commentId = created.body.data.id as string;

    const edit = await updateComment(member2, commentId, 'hijacked');
    expect(edit.status).toBe(403);

    const remove = await deleteComment(member2, commentId);
    expect(remove.status).toBe(403);

    const still = await listComments(member, task);
    expect(
      still.body.data.items.some(
        (c: { id: string; content: string }) =>
          c.id === commentId && c.content === 'Owned by member',
      ),
    ).toBe(true);
  });

  it('lets owner and admin moderate any comment', async () => {
    const created = await createComment(member, task, 'Moderate me');
    expect(created.status).toBe(201);
    const commentId = created.body.data.id as string;

    const adminEdit = await updateComment(admin, commentId, 'Edited by admin');
    expect(adminEdit.status).toBe(200);
    expect(adminEdit.body.data.content).toBe('Edited by admin');

    const ownerDelete = await deleteComment(owner, commentId);
    expect(ownerDelete.status).toBe(204);

    const list = await listComments(owner, task);
    expect(list.body.data.items.some((c: { id: string }) => c.id === commentId)).toBe(false);
  });

  it('returns 404 for unknown and cross-tenant comment ids', async () => {
    const created = await createComment(member, task, 'Tenant scoped');
    expect(created.status).toBe(201);
    const commentId = created.body.data.id as string;
    const unknown = randomUUID();

    expect((await updateComment(owner, unknown, 'x')).status).toBe(404);
    expect((await deleteComment(owner, unknown)).status).toBe(404);
    expect((await listComments(owner, unknown)).status).toBe(404);

    expect((await listComments(outsider, task)).status).toBe(404);
    expect((await createComment(outsider, task, 'intruder')).status).toBe(404);
    expect((await updateComment(outsider, commentId, 'stolen')).status).toBe(404);
    expect((await deleteComment(outsider, commentId)).status).toBe(404);
  });

  it('writes one audit row per successful change and none on rejects', async () => {
    const auditTask = await createTask(owner.token, project, 'Audit Comment Task');
    const countActivity = () => prisma.activityLog.count({ where: { organizationId: org } });

    const beforeCreate = await countActivity();
    const created = await createComment(member, auditTask, 'Audited');
    expect(created.status).toBe(201);
    const commentId = created.body.data.id as string;
    expect(await countActivity()).toBe(beforeCreate + 1);

    const createdRow = await prisma.activityLog.findFirst({
      where: {
        organizationId: org,
        entityType: 'comment',
        entityId: commentId,
        action: 'comment.created',
      },
    });
    expect(createdRow?.actorId).toBe(member.id);
    expect(createdRow?.metadata).toEqual({ taskId: auditTask });

    const beforeUpdate = await countActivity();
    const edited = await updateComment(member, commentId, 'Audited edit');
    expect(edited.status).toBe(200);
    expect(await countActivity()).toBe(beforeUpdate + 1);

    const updatedRow = await prisma.activityLog.findFirst({
      where: {
        organizationId: org,
        entityType: 'comment',
        entityId: commentId,
        action: 'comment.updated',
      },
    });
    expect(updatedRow?.metadata).toEqual({ taskId: auditTask });

    const beforeRejects = await countActivity();
    expect((await updateComment(member2, commentId, 'nope')).status).toBe(403);
    expect((await createComment(guest, auditTask, 'nope')).status).toBe(403);
    expect(await countActivity()).toBe(beforeRejects);

    const beforeDelete = await countActivity();
    expect((await deleteComment(member, commentId)).status).toBe(204);
    expect(await countActivity()).toBe(beforeDelete + 1);

    const deletedRow = await prisma.activityLog.findFirst({
      where: {
        organizationId: org,
        entityType: 'comment',
        entityId: commentId,
        action: 'comment.deleted',
      },
    });
    expect(deletedRow?.metadata).toEqual({ taskId: auditTask });

    const rows = await prisma.activityLog.count({
      where: { organizationId: org, entityType: 'comment', entityId: commentId },
    });
    expect(rows).toBe(3);
  });
});
