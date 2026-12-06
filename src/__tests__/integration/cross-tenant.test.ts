import request from 'supertest';
import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { app } from '../../app';
import {
  assertTestDatabase,
  createOrganization,
  createProject,
  createTask,
  registerAndLogin,
  TestUser,
} from './helpers';

/**
 * Goal #1 of Phase 1: a user in Org A can never read or mutate Org B data.
 * Every denial must come from the tenant middleware (404 for foreign ids, so
 * the response is indistinguishable from an unknown id), not handler code.
 */
describe('cross-tenant isolation', () => {
  let alice: TestUser;
  let bob: TestUser;
  let orgA: string;
  let projectA: string;
  let taskA: string;
  let commentA: string;
  let labelA: string;
  let orgB: string;

  beforeAll(async () => {
    assertTestDatabase();
    alice = await registerAndLogin('Alice');
    bob = await registerAndLogin('Bob');
    orgA = await createOrganization(alice.token, `Org A ${Date.now()}`);
    projectA = await createProject(alice.token, orgA, 'Project A');
    taskA = await createTask(alice.token, projectA, 'Task A');
    const comment = await request(app)
      .post(`/api/v1/tasks/${taskA}/comments`)
      .set('authorization', `Bearer ${alice.token}`)
      .send({ content: 'Tenant A comment' });
    expect(comment.status).toBe(201);
    commentA = comment.body.data.id as string;

    const label = await request(app)
      .post(`/api/v1/organizations/${orgA}/labels`)
      .set('authorization', `Bearer ${alice.token}`)
      .send({ name: 'Tenant A Label' });
    expect(label.status).toBe(201);
    labelA = label.body.data.id as string;

    orgB = await createOrganization(bob.token, `Org B ${Date.now()}`);
  });

  const asBob = (req: request.Test) => req.set('authorization', `Bearer ${bob.token}`);

  it('denies all organization routes to a non-member with 404', async () => {
    const cases: Array<[string, string, unknown?]> = [
      ['get', `/api/v1/organizations/${orgA}`],
      ['put', `/api/v1/organizations/${orgA}`, { description: 'stolen' }],
      ['delete', `/api/v1/organizations/${orgA}`],
      ['get', `/api/v1/organizations/${orgA}/members`],
      ['get', `/api/v1/organizations/${orgA}/role`],
      ['post', `/api/v1/organizations/${orgA}/members`, { email: 'x@example.com' }],
      ['put', `/api/v1/organizations/${orgA}/members/${alice.id}/role`, { role: 'ADMIN' }],
      ['delete', `/api/v1/organizations/${orgA}/members/${alice.id}`],
    ];

    for (const [method, path, body] of cases) {
      const req = (request(app) as any)[method](path);
      const res = await asBob(body ? req.send(body) : req);
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(404);
      expect(res.body.success).toBe(false);
    }
  });

  it('denies all project routes to a non-member with 404', async () => {
    const cases: Array<[string, string, unknown?]> = [
      ['get', `/api/v1/organizations/${orgA}/projects`],
      ['post', `/api/v1/organizations/${orgA}/projects`, { name: 'intruder project' }],
      ['get', `/api/v1/organizations/${orgA}/projects/stats`],
      ['get', `/api/v1/projects/${projectA}`],
      ['put', `/api/v1/projects/${projectA}`, { description: 'stolen' }],
      ['post', `/api/v1/projects/${projectA}/archive`],
      ['delete', `/api/v1/projects/${projectA}`],
      ['post', `/api/v1/projects/${projectA}/restore`],
    ];

    for (const [method, path, body] of cases) {
      const req = (request(app) as any)[method](path);
      const res = await asBob(body ? req.send(body) : req);
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(404);
    }
  });

  it('denies all task routes to a non-member with 404', async () => {
    const cases: Array<[string, string, unknown?]> = [
      ['get', `/api/v1/projects/${projectA}/tasks`],
      ['post', `/api/v1/projects/${projectA}/tasks`, { title: 'intruder task' }],
      ['get', `/api/v1/tasks/${taskA}`],
      ['patch', `/api/v1/tasks/${taskA}`, { title: 'stolen', version: 1 }],
      ['delete', `/api/v1/tasks/${taskA}`],
    ];

    for (const [method, path, body] of cases) {
      const req = (request(app) as any)[method](path);
      const res = await asBob(body ? req.send(body) : req);
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(404);
    }
  });

  it('denies all comment routes to a non-member with 404', async () => {
    const cases: Array<[string, string, unknown?]> = [
      ['get', `/api/v1/tasks/${taskA}/comments`],
      ['post', `/api/v1/tasks/${taskA}/comments`, { content: 'intruder comment' }],
      ['patch', `/api/v1/comments/${commentA}`, { content: 'stolen' }],
      ['delete', `/api/v1/comments/${commentA}`],
    ];

    for (const [method, path, body] of cases) {
      const req = (request(app) as any)[method](path);
      const res = await asBob(body ? req.send(body) : req);
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(404);
      expect(res.body.success).toBe(false);
    }
  });

  it('denies all label routes to a non-member with 404', async () => {
    const cases: Array<[string, string, unknown?]> = [
      ['get', `/api/v1/organizations/${orgA}/labels`],
      ['post', `/api/v1/organizations/${orgA}/labels`, { name: 'intruder label' }],
      ['patch', `/api/v1/labels/${labelA}`, { name: 'stolen' }],
      ['delete', `/api/v1/labels/${labelA}`],
      ['post', `/api/v1/tasks/${taskA}/labels/${labelA}`],
      ['delete', `/api/v1/tasks/${taskA}/labels/${labelA}`],
    ];

    for (const [method, path, body] of cases) {
      const req = (request(app) as any)[method](path);
      const res = await asBob(body ? req.send(body) : req);
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(404);
      expect(res.body.success).toBe(false);
    }
  });

  it('denies the activity log of another tenant with 404', async () => {
    const res = await asBob(request(app).get(`/api/v1/organizations/${orgA}/activity`));
    expect(res.status).toBe(404);
  });

  it('lists only the caller’s own organizations and projects', async () => {
    const orgs = await asBob(request(app).get('/api/v1/organizations'));
    expect(orgs.status).toBe(200);
    const orgIds = orgs.body.data.map((o: { id: string }) => o.id);
    expect(orgIds).toContain(orgB);
    expect(orgIds).not.toContain(orgA);

    const projects = await asBob(request(app).get(`/api/v1/organizations/${orgB}/projects`));
    expect(projects.status).toBe(200);
    expect(Array.isArray(projects.body.data.items)).toBe(true);
    expect(projects.body.data.pagination).toMatchObject({
      page: 1,
      limit: 10,
      hasPrev: false,
    });
    const projectIds = projects.body.data.items.map((p: { id: string }) => p.id);
    expect(projectIds).not.toContain(projectA);
  });

  it('returns 404 (not data) for unknown ids inside the caller’s own tenant scope', async () => {
    const unknown = randomUUID();
    const project = await request(app)
      .get(`/api/v1/projects/${unknown}`)
      .set('authorization', `Bearer ${alice.token}`);
    expect(project.status).toBe(404);

    const org = await request(app)
      .get(`/api/v1/organizations/${unknown}`)
      .set('authorization', `Bearer ${alice.token}`);
    expect(org.status).toBe(404);

    const comment = await request(app)
      .patch(`/api/v1/comments/${unknown}`)
      .set('authorization', `Bearer ${alice.token}`)
      .send({ content: 'nope' });
    expect(comment.status).toBe(404);

    const label = await request(app)
      .patch(`/api/v1/labels/${unknown}`)
      .set('authorization', `Bearer ${alice.token}`)
      .send({ name: 'nope' });
    expect(label.status).toBe(404);
  });
});
