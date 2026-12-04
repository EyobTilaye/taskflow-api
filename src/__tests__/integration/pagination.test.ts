import request from 'supertest';
import { describe, it, expect, beforeAll } from 'vitest';
import { app } from '../../app';
import {
  assertTestDatabase,
  createOrganization,
  createProject,
  createTask,
  registerAndLogin,
  updateTask,
  TestUser,
} from './helpers';

/**
 * P1-5: every list endpoint returns the same envelope:
 * { items: T[], pagination: { page, limit, total, totalPages, hasNext, hasPrev } }
 */
describe('pagination envelope', () => {
  let owner: TestUser;
  let org: string;
  let project: string;

  const auth = (req: request.Test) => req.set('authorization', `Bearer ${owner.token}`);

  beforeAll(async () => {
    assertTestDatabase();
    owner = await registerAndLogin('Pagination Owner');
    org = await createOrganization(owner.token, `Pagination Org ${Date.now()}`);
    project = await createProject(owner.token, org, 'Pagination Project');

    const first = await createTask(owner.token, project, 'Pagination Task 1');
    const second = await createTask(owner.token, project, 'Pagination Task 2');

    // Two audit entries make hasNext/hasPrev meaningful for activity too.
    const firstUpdate = await updateTask(owner.token, first, { status: 'IN_PROGRESS', version: 1 });
    expect(firstUpdate.status).toBe(200);
    const secondUpdate = await updateTask(owner.token, second, { priority: 'HIGH', version: 1 });
    expect(secondUpdate.status).toBe(200);
  });

  it('wraps projects in { items, pagination }', async () => {
    const res = await auth(
      request(app).get(`/api/v1/organizations/${org}/projects?page=1&limit=1`),
    );

    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.pagination).toEqual({
      page: 1,
      limit: 1,
      total: 1,
      totalPages: 1,
      hasNext: false,
      hasPrev: false,
    });
  });

  it('wraps tasks with correct hasNext/hasPrev on both pages', async () => {
    const first = await auth(
      request(app).get(`/api/v1/projects/${project}/tasks?page=1&limit=1`),
    );
    expect(first.status).toBe(200);
    expect(first.body.data.items).toHaveLength(1);
    expect(first.body.data.pagination).toEqual({
      page: 1,
      limit: 1,
      total: 2,
      totalPages: 2,
      hasNext: true,
      hasPrev: false,
    });

    const second = await auth(
      request(app).get(`/api/v1/projects/${project}/tasks?page=2&limit=1`),
    );
    expect(second.status).toBe(200);
    expect(second.body.data.items).toHaveLength(1);
    expect(second.body.data.pagination).toEqual({
      page: 2,
      limit: 1,
      total: 2,
      totalPages: 2,
      hasNext: false,
      hasPrev: true,
    });
  });

  it('wraps activity in { items, pagination }', async () => {
    const first = await auth(
      request(app).get(`/api/v1/organizations/${org}/activity?page=1&limit=1`),
    );
    expect(first.status).toBe(200);
    expect(first.body.data.items).toHaveLength(1);
    expect(first.body.data.pagination).toEqual({
      page: 1,
      limit: 1,
      total: 2,
      totalPages: 2,
      hasNext: true,
      hasPrev: false,
    });

    const second = await auth(
      request(app).get(`/api/v1/organizations/${org}/activity?page=2&limit=1`),
    );
    expect(second.status).toBe(200);
    expect(second.body.data.items).toHaveLength(1);
    expect(second.body.data.pagination).toEqual({
      page: 2,
      limit: 1,
      total: 2,
      totalPages: 2,
      hasNext: false,
      hasPrev: true,
    });
  });
});
