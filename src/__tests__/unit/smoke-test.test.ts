import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { runSmokeTest } from '../../../scripts/smoke-test';

interface MockResult {
  status: number;
  body: unknown;
}

type MockHandler = (
  method: string,
  url: string,
  body: unknown,
) => MockResult | undefined;

const startMockApi = async (
  handler: MockHandler,
): Promise<{ baseUrl: string; close: () => Promise<void> }> => {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      let body: unknown = undefined;
      if (text.length > 0) {
        try {
          body = JSON.parse(text) as unknown;
        } catch {
          body = text;
        }
      }
      const result = handler(req.method ?? 'GET', req.url ?? '/', body) ?? {
        status: 404,
        body: { code: 'NOT_FOUND' },
      };
      res.writeHead(result.status, {
        'content-type': 'application/json',
        'x-request-id': 'smoke-req-1',
      });
      res.end(JSON.stringify(result.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
};

const successHandler =
  (memory: { title?: string }, requests: string[]): MockHandler =>
  (method, url, body) => {
    requests.push(`${method} ${url}`);
    if (method === 'GET' && url === '/health/ready') {
      return {
        status: 200,
        body: { status: 'ok', checks: { database: 'up', redis: 'up', draining: false } },
      };
    }
    if (method === 'POST' && url === '/api/v1/auth/register') {
      return { status: 201, body: { success: true, data: { id: 'user-1' } } };
    }
    if (method === 'POST' && url === '/api/v1/auth/login') {
      return {
        status: 200,
        body: { success: true, data: { tokens: { accessToken: 'token-1' } } },
      };
    }
    if (method === 'POST' && url === '/api/v1/organizations') {
      return { status: 201, body: { success: true, data: { id: 'org-1' } } };
    }
    if (method === 'POST' && url === '/api/v1/organizations/org-1/projects') {
      return { status: 201, body: { success: true, data: { id: 'project-1' } } };
    }
    if (method === 'POST' && url === '/api/v1/projects/project-1/tasks') {
      const title = (body as { title?: string } | undefined)?.title;
      memory.title = title;
      return { status: 201, body: { success: true, data: { id: 'task-1', title } } };
    }
    if (method === 'GET' && url === '/api/v1/tasks/task-1') {
      return { status: 200, body: { success: true, data: { id: 'task-1', title: memory.title } } };
    }
    return undefined;
  };

describe('smoke-test script', () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  it('walks readiness, auth, organization, project, and task flow', async () => {
    const requests: string[] = [];
    const mock = await startMockApi(successHandler({}, requests));
    closers.push(mock.close);

    const result = await runSmokeTest({ baseUrl: mock.baseUrl });

    expect(result).toMatchObject({
      organizationId: 'org-1',
      projectId: 'project-1',
      taskId: 'task-1',
      requestId: 'smoke-req-1',
    });
    expect(requests).toEqual([
      'GET /health/ready',
      'POST /api/v1/auth/register',
      'POST /api/v1/auth/login',
      'POST /api/v1/organizations',
      'POST /api/v1/organizations/org-1/projects',
      'POST /api/v1/projects/project-1/tasks',
      'GET /api/v1/tasks/task-1',
    ]);
  });

  it('uses supplied smoke credentials without registering a new user', async () => {
    const requests: string[] = [];
    const mock = await startMockApi(successHandler({}, requests));
    closers.push(mock.close);

    const result = await runSmokeTest({
      baseUrl: mock.baseUrl,
      email: 'smoke@example.test',
      password: 'SmokePassword1',
    });

    expect(result.email).toBe('smoke@example.test');
    expect(requests).not.toContain('POST /api/v1/auth/register');
    expect(requests).toContain('POST /api/v1/auth/login');
  });

  it('fails fast on unhealthy readiness and rejected login', async () => {
    const unhealthy = await startMockApi((method, url) =>
      method === 'GET' && url === '/health/ready'
        ? { status: 503, body: { status: 'error', checks: { draining: true } } }
        : undefined,
    );
    closers.push(unhealthy.close);
    await expect(runSmokeTest({ baseUrl: unhealthy.baseUrl })).rejects.toThrow(
      'GET /health/ready expected 200, got 503',
    );

    const denied = await startMockApi((method, url) => {
      if (method === 'POST' && url === '/api/v1/auth/login') {
        return {
          status: 401,
          body: { message: 'Invalid email or password', error: { code: 'UNAUTHORIZED' } },
        };
      }
      return successHandler({}, [])(method, url, undefined);
    });
    closers.push(denied.close);
    await expect(
      runSmokeTest({
        baseUrl: denied.baseUrl,
        email: 'smoke@example.test',
        password: 'WrongPassword1',
      }),
    ).rejects.toThrow('POST /api/v1/auth/login expected 200, got 401');
  });
});
