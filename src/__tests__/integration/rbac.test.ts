import request from 'supertest';
import { describe, it, expect, beforeAll } from 'vitest';
import { app } from '../../app';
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

/**
 * Slice 1 acceptance: the permission matrix from docs/system_design.md,
 * enforced by middleware — no role string comparisons in handlers.
 */
describe('role matrix', () => {
  let owner: TestUser;
  let admin: TestUser;
  let manager: TestUser;
  let member: TestUser;
  let member2: TestUser;
  let guest: TestUser;
  let org: string;
  let project: string;
  let task: string;

  const as = (user: TestUser) => `Bearer ${user.token}`;
  const bearer = (user: TestUser, method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string) =>
    (request(app) as any)[method](path).set('authorization', as(user));

  beforeAll(async () => {
    assertTestDatabase();
    owner = await registerAndLogin('Owner');
    org = await createOrganization(owner.token, `RBAC Org ${Date.now()}`);
    project = await createProject(owner.token, org, 'RBAC Project');
    task = await createTask(owner.token, project, 'RBAC Task');

    admin = await createMember(owner.token, org, 'ADMIN');
    manager = await createMember(owner.token, org, 'MANAGER');
    member = await createMember(owner.token, org, 'MEMBER');
    member2 = await createMember(owner.token, org, 'MEMBER');
    guest = await createMember(owner.token, org, 'GUEST');
  });

  it('admin can update the org and invite, but cannot delete it', async () => {
    const update = await bearer(admin, 'put', `/api/v1/organizations/${org}`).send({ description: 'by admin' });
    expect(update.status).toBe(200);

    const invite = await bearer(admin, 'post', `/api/v1/organizations/${org}/members`).send({
      email: (await registerAndLogin('Admin Invited')).email,
      role: 'GUEST',
    });
    expect(invite.status).toBe(201);

    const remove = await bearer(admin, 'delete', `/api/v1/organizations/${org}`);
    expect(remove.status).toBe(403);
  });

  it('manager can create and update a project but cannot archive it', async () => {
    const created = await bearer(manager, 'post', `/api/v1/organizations/${org}/projects`).send({
      name: 'Manager Project',
    });
    expect(created.status).toBe(201);

    const updated = await bearer(manager, 'put', `/api/v1/projects/${project}`).send({
      description: 'by manager',
    });
    expect(updated.status).toBe(200);

    const archived = await bearer(manager, 'post', `/api/v1/projects/${project}/archive`);
    expect(archived.status).toBe(403);

    const deleted = await bearer(manager, 'delete', `/api/v1/projects/${project}`);
    expect(deleted.status).toBe(403);
  });

  it('member cannot create, update, archive, or delete a project', async () => {
    const created = await bearer(member, 'post', `/api/v1/organizations/${org}/projects`).send({
      name: 'Member Project',
    });
    expect(created.status).toBe(403);

    const updated = await bearer(member, 'put', `/api/v1/projects/${project}`).send({
      description: 'by member',
    });
    expect(updated.status).toBe(403);

    const archived = await bearer(member, 'post', `/api/v1/projects/${project}/archive`);
    expect(archived.status).toBe(403);

    const deleted = await bearer(member, 'delete', `/api/v1/projects/${project}`);
    expect(deleted.status).toBe(403);
  });

  it('guest can read but cannot write anything', async () => {
    const ownerComment = await bearer(owner, 'post', `/api/v1/tasks/${task}/comments`).send({
      content: 'Owner comment',
    });
    expect(ownerComment.status).toBe(201);
    const ownerCommentId = ownerComment.body.data.id as string;

    const ownerLabel = await bearer(owner, 'post', `/api/v1/organizations/${org}/labels`).send({
      name: 'Guest Read Label',
    });
    expect(ownerLabel.status).toBe(201);
    const ownerLabelId = ownerLabel.body.data.id as string;

    const reads = [
      await bearer(guest, 'get', `/api/v1/organizations/${org}`),
      await bearer(guest, 'get', `/api/v1/organizations/${org}/members`),
      await bearer(guest, 'get', `/api/v1/organizations/${org}/labels`),
      await bearer(guest, 'get', `/api/v1/projects/${project}`),
      await bearer(guest, 'get', `/api/v1/tasks/${task}`),
      await bearer(guest, 'get', `/api/v1/projects/${project}/tasks`),
      await bearer(guest, 'get', `/api/v1/tasks/${task}/comments`),
      await bearer(guest, 'get', `/api/v1/organizations/${org}/activity`),
    ];
    for (const res of reads) {
      expect(res.status).toBe(200);
    }

    const writes = [
      await bearer(guest, 'put', `/api/v1/organizations/${org}`).send({ description: 'nope' }),
      await bearer(guest, 'post', `/api/v1/organizations/${org}/projects`).send({ name: 'Nope' }),
      await bearer(guest, 'post', `/api/v1/projects/${project}/tasks`).send({ title: 'Nope' }),
      await bearer(guest, 'patch', `/api/v1/tasks/${task}`).send({ title: 'Nope', version: 1 }),
      await bearer(guest, 'delete', `/api/v1/tasks/${task}`),
      await bearer(guest, 'post', `/api/v1/tasks/${task}/comments`).send({ content: 'Nope' }),
      await bearer(guest, 'patch', `/api/v1/comments/${ownerCommentId}`).send({ content: 'Nope' }),
      await bearer(guest, 'delete', `/api/v1/comments/${ownerCommentId}`),
      await bearer(guest, 'post', `/api/v1/organizations/${org}/labels`).send({ name: 'Nope' }),
      await bearer(guest, 'patch', `/api/v1/labels/${ownerLabelId}`).send({ name: 'Nope' }),
      await bearer(guest, 'delete', `/api/v1/labels/${ownerLabelId}`),
      await bearer(guest, 'post', `/api/v1/tasks/${task}/labels/${ownerLabelId}`),
      await bearer(guest, 'delete', `/api/v1/tasks/${task}/labels/${ownerLabelId}`),
      await bearer(guest, 'post', `/api/v1/organizations/${org}/members`).send({
        email: 'x@example.com',
        role: 'GUEST',
      }),
    ];
    for (const res of writes) {
      expect(res.status).toBe(403);
    }
  });

  it('member can create and update a task but cannot delete or assign it', async () => {
    const created = await bearer(member, 'post', `/api/v1/projects/${project}/tasks`).send({
      title: 'Member Task',
    });
    expect(created.status).toBe(201);
    const memberIdTask = created.body.data.id as string;

    const current = await getTask(member.token, task);
    const updated = await updateTask(member.token, task, {
      title: 'Member edited title',
      version: current.version,
    });
    expect(updated.status).toBe(200);
    expect(updated.body.data.version).toBe(current.version + 1);

    const removed = await bearer(member, 'delete', `/api/v1/tasks/${task}`);
    expect(removed.status).toBe(403);

    const beforeAssign = await getTask(member.token, task);
    const assigned = await updateTask(member.token, task, {
      assigneeId: member2.id,
      version: beforeAssign.version,
    });
    expect(assigned.status).toBe(403); // member lacks task:assign

    // member's own task can be deleted by nobody but higher roles; member lacks task:delete
    const removedOwn = await bearer(member, 'delete', `/api/v1/tasks/${memberIdTask}`);
    expect(removedOwn.status).toBe(403);
  });

  it('member can comment and edit or delete their own, but not another member’s', async () => {
    const commentTask = await createTask(member.token, project, 'Member Comment Task');

    const created = await bearer(member, 'post', `/api/v1/tasks/${commentTask}/comments`).send({
      content: 'Mine',
    });
    expect(created.status).toBe(201);
    const commentId = created.body.data.id as string;

    const edited = await bearer(member, 'patch', `/api/v1/comments/${commentId}`).send({
      content: 'Mine edited',
    });
    expect(edited.status).toBe(200);
    expect(edited.body.data.content).toBe('Mine edited');

    const foreignEdit = await bearer(member2, 'patch', `/api/v1/comments/${commentId}`).send({
      content: 'Not yours',
    });
    expect(foreignEdit.status).toBe(403);

    const foreignDelete = await bearer(member2, 'delete', `/api/v1/comments/${commentId}`);
    expect(foreignDelete.status).toBe(403);

    const ownDelete = await bearer(member, 'delete', `/api/v1/comments/${commentId}`);
    expect(ownDelete.status).toBe(204);
  });

  it('manager and member label permissions follow the matrix', async () => {
    const created = await bearer(manager, 'post', `/api/v1/organizations/${org}/labels`).send({
      name: 'Manager Label',
    });
    expect(created.status).toBe(201);
    const labelId = created.body.data.id as string;

    const updated = await bearer(manager, 'patch', `/api/v1/labels/${labelId}`).send({
      color: '#334155',
    });
    expect(updated.status).toBe(200);

    const managerDelete = await bearer(manager, 'delete', `/api/v1/labels/${labelId}`);
    expect(managerDelete.status).toBe(403);

    const memberCreate = await bearer(member, 'post', `/api/v1/organizations/${org}/labels`).send({
      name: 'Member Label',
    });
    expect(memberCreate.status).toBe(403);

    const memberUpdate = await bearer(member, 'patch', `/api/v1/labels/${labelId}`).send({
      name: 'Nope',
    });
    expect(memberUpdate.status).toBe(403);

    const memberDelete = await bearer(member, 'delete', `/api/v1/labels/${labelId}`);
    expect(memberDelete.status).toBe(403);

    const attach = await bearer(member, 'post', `/api/v1/tasks/${task}/labels/${labelId}`);
    expect(attach.status).toBe(200);

    const detach = await bearer(member, 'delete', `/api/v1/tasks/${task}/labels/${labelId}`);
    expect(detach.status).toBe(200);

    const adminCreated = await bearer(admin, 'post', `/api/v1/organizations/${org}/labels`).send({
      name: 'Admin Label',
    });
    expect(adminCreated.status).toBe(201);

    const adminDelete = await bearer(admin, 'delete', `/api/v1/labels/${adminCreated.body.data.id}`);
    expect(adminDelete.status).toBe(204);
  });

  it('manager can assign and delete tasks', async () => {
    const current = await getTask(manager.token, task);
    const assigned = await updateTask(manager.token, task, {
      assigneeId: member2.id,
      version: current.version,
    });
    expect(assigned.status).toBe(200);
    expect(assigned.body.data.assigneeId).toBe(member2.id);

    const removed = await bearer(manager, 'delete', `/api/v1/tasks/${task}`);
    expect(removed.status).toBe(204);
  });

  it('member cannot invite, change roles, or remove members', async () => {
    const invite = await bearer(member, 'post', `/api/v1/organizations/${org}/members`).send({
      email: 'someone@example.com',
      role: 'MEMBER',
    });
    expect(invite.status).toBe(403);

    const role = await bearer(member, 'put', `/api/v1/organizations/${org}/members/${member2.id}/role`).send({
      role: 'ADMIN',
    });
    expect(role.status).toBe(403);

    const remove = await bearer(member, 'delete', `/api/v1/organizations/${org}/members/${member2.id}`);
    expect(remove.status).toBe(403);
  });

  it('project restore uses the central PROJECT_UPDATE permission', async () => {
    const restorable = await createProject(owner.token, org, 'Restore Project');

    const archived = await bearer(owner, 'post', `/api/v1/projects/${restorable}/archive`);
    expect(archived.status).toBe(204);

    // MANAGER has project:update, so route and service must agree on restore.
    const managerRestore = await bearer(manager, 'post', `/api/v1/projects/${restorable}/restore`);
    expect(managerRestore.status).toBe(200);

    const archivedAgain = await bearer(owner, 'post', `/api/v1/projects/${restorable}/archive`);
    expect(archivedAgain.status).toBe(204);

    // MEMBER lacks project:update and is denied by both layers.
    const memberRestore = await bearer(member, 'post', `/api/v1/projects/${restorable}/restore`);
    expect(memberRestore.status).toBe(403);
  });

  it('owner can archive and permanently delete a project, then delete the org (last)', async () => {
    const archived = await bearer(owner, 'post', `/api/v1/projects/${project}/archive`);
    expect(archived.status).toBe(204);

    const deleted = await bearer(owner, 'delete', `/api/v1/projects/${project}`);
    expect(deleted.status).toBe(204);

    const removed = await bearer(owner, 'delete', `/api/v1/organizations/${org}`);
    expect(removed.status).toBe(204);
  });
});
