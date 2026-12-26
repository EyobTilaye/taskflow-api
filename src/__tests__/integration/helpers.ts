import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { app } from '../../app';

export const PASSWORD = 'Password1';

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** Invoke a supertest request with a runtime-selected HTTP method. */
export const requestWithMethod = (method: HttpMethod, path: string): request.Test => {
  const agent = request(app);
  switch (method) {
    case 'get':
      return agent.get(path);
    case 'post':
      return agent.post(path);
    case 'put':
      return agent.put(path);
    case 'patch':
      return agent.patch(path);
    case 'delete':
      return agent.delete(path);
    default: {
      const exhaustive: never = method;
      throw new Error(`Unsupported HTTP method: ${String(exhaustive)}`);
    }
  }
};

export interface TestUser {
  id: string;
  email: string;
  token: string;
}

export type Role = 'OWNER' | 'ADMIN' | 'MANAGER' | 'MEMBER' | 'GUEST';

/**
 * Safety net: never let an integration test run against the development
 * database, even if the vitest setup file is bypassed.
 */
export const assertTestDatabase = (): void => {
  const url = process.env.DATABASE_URL ?? '';
  const explicit = process.env.TEST_DATABASE_URL;
  const isTest = url.includes('taskflow_test') || (explicit !== undefined && url === explicit);
  if (!isTest) {
    const redacted = url.replace(/\/\/[^@]*@/, '//***@');
    throw new Error(
      `Refusing to run integration tests against "${redacted}". ` +
        'Expected taskflow_test (derived by src/__tests__/setup.ts) or TEST_DATABASE_URL.',
    );
  }
};

const expectStatus = (res: request.Response, expected: number | number[], context: string) => {
  const ok = Array.isArray(expected) ? expected.includes(res.status) : res.status === expected;
  if (!ok) {
    throw new Error(
      `${context}: expected ${expected}, got ${res.status} — ${JSON.stringify(res.body)}`,
    );
  }
  return res;
};

export const registerAndLogin = async (name = 'Test User'): Promise<TestUser> => {
  const email = `${randomUUID()}@itest.local`;
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({ name, email, password: PASSWORD });
  expectStatus(reg, 201, `register ${email}`);

  const login = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  expectStatus(login, 200, `login ${email}`);

  return {
    id: login.body.data.user.id as string,
    email,
    token: login.body.data.tokens.accessToken as string,
  };
};

export const createOrganization = async (token: string, name = `Org ${randomUUID().slice(0, 8)}`): Promise<string> => {
  const res = await request(app)
    .post('/api/v1/organizations')
    .set('authorization', `Bearer ${token}`)
    .send({ name });
  expectStatus(res, 201, `create organization ${name}`);
  return res.body.data.id as string;
};

export const createProject = async (
  token: string,
  organizationId: string,
  name = `Project ${randomUUID().slice(0, 8)}`,
): Promise<string> => {
  const res = await request(app)
    .post(`/api/v1/organizations/${organizationId}/projects`)
    .set('authorization', `Bearer ${token}`)
    .send({ name });
  expectStatus(res, 201, `create project ${name}`);
  return res.body.data.id as string;
};

export const createTask = async (
  token: string,
  projectId: string,
  title = `Task ${randomUUID().slice(0, 8)}`,
): Promise<string> => {
  const res = await request(app)
    .post(`/api/v1/projects/${projectId}/tasks`)
    .set('authorization', `Bearer ${token}`)
    .send({ title });
  expectStatus(res, 201, `create task ${title}`);
  return res.body.data.id as string;
};

/** Registers a fresh user, invites them into the org with `role`, returns them. */
export const createMember = async (
  ownerToken: string,
  organizationId: string,
  role: Role,
): Promise<TestUser> => {
  const user = await registerAndLogin(`${role} User`);
  const res = await request(app)
    .post(`/api/v1/organizations/${organizationId}/members`)
    .set('authorization', `Bearer ${ownerToken}`)
    .send({ email: user.email, role });
  expectStatus(res, [200, 201], `invite ${role} ${user.email}`);
  return user;
};

export const getTask = async (token: string, taskId: string) => {
  const res = await request(app)
    .get(`/api/v1/tasks/${taskId}`)
    .set('authorization', `Bearer ${token}`);
  expectStatus(res, 200, `get task ${taskId}`);
  return res.body.data;
};

export const updateTask = async (
  token: string,
  taskId: string,
  patch: Record<string, unknown>,
) => {
  return request(app)
    .patch(`/api/v1/tasks/${taskId}`)
    .set('authorization', `Bearer ${token}`)
    .send(patch);
};

export const getActivity = async (token: string, organizationId: string) => {
  const res = await request(app)
    .get(`/api/v1/organizations/${organizationId}/activity`)
    .set('authorization', `Bearer ${token}`);
  expectStatus(res, 200, `get activity ${organizationId}`);
  return res.body.data as {
    items: Array<{
      action: string;
      entityId: string;
      entityType: string;
      metadata: Record<string, unknown>;
      actor: { id: string; email: string } | null;
    }>;
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
      hasNext: boolean;
      hasPrev: boolean;
    };
  };
};
