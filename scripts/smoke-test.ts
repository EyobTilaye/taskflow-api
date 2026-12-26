/* eslint-disable no-console */
/**
 * Post-deploy smoke test for the TaskFlow API.
 *
 * Flow: readiness (`/health/ready`) -> login (or register + login for a fresh
 * account) -> create organization -> create project -> create task -> read task.
 *
 * Usage:
 *   SMOKE_BASE_URL=https://api.staging.example.com npm run smoke
 *   SMOKE_BASE_URL=https://api.example.com SMOKE_EMAIL=... SMOKE_PASSWORD=... npm run smoke
 *
 * In production with `REQUIRE_EMAIL_VERIFICATION=true`, provide credentials for
 * an existing verified account via `SMOKE_EMAIL` / `SMOKE_PASSWORD`. Without
 * them the script registers a fresh unique account, which only works where
 * login does not require prior email verification.
 */

export interface SmokeOptions {
  baseUrl: string;
  email?: string;
  password?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export interface SmokeResult {
  requestId?: string;
  email: string;
  organizationId: string;
  projectId: string;
  taskId: string;
}

interface ApiResponse {
  status: number;
  body: unknown;
  requestId?: string;
}

const DEFAULT_PASSWORD = 'SmokeTest1';

const asRecord = (value: unknown, context: string): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${context}: expected an object`);
  }
  return value as Record<string, unknown>;
};

const asString = (value: unknown, context: string): string => {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${context}: expected a non-empty string`);
  }
  return value;
};

const responseData = (body: unknown, context: string): Record<string, unknown> =>
  asRecord(asRecord(body, `${context} response`).data, `${context} data`);

const safeBodySummary = (body: unknown): string => {
  if (typeof body !== 'object' || body === null) return '';
  const record = body as Record<string, unknown>;
  const message = typeof record.message === 'string' ? record.message : '';
  const error = typeof record.error === 'object' && record.error !== null
    ? (record.error as Record<string, unknown>)
    : undefined;
  const code = typeof error?.code === 'string' ? error.code : '';
  const parts = [message, code].filter((part) => part.length > 0);
  return parts.length > 0 ? ` (${parts.join(' / ')})` : '';
};

const request = async (
  fetchFn: typeof fetch,
  baseUrl: string,
  method: string,
  path: string,
  options: { token?: string; body?: unknown; timeoutMs: number },
): Promise<ApiResponse> => {
  const headers: Record<string, string> = {};
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['content-type'] = 'application/json';

  const response = await fetchFn(`${baseUrl}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: AbortSignal.timeout(options.timeoutMs),
  });
  const text = await response.text();
  let body: unknown = null;
  if (text.length > 0) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = text;
    }
  }
  const requestId = response.headers.get('x-request-id') ?? undefined;
  return { status: response.status, body, requestId };
};

const expectStatus = async (
  fetchFn: typeof fetch,
  baseUrl: string,
  method: string,
  path: string,
  options: {
    token?: string;
    body?: unknown;
    timeoutMs: number;
    expected: number | number[];
  },
): Promise<ApiResponse> => {
  const response = await request(fetchFn, baseUrl, method, path, options);
  const expected = Array.isArray(options.expected) ? options.expected : [options.expected];
  if (!expected.includes(response.status)) {
    throw new Error(
      `${method} ${path} expected ${expected.join('/')}, got ${response.status}` +
        `${safeBodySummary(response.body)} (requestId=${response.requestId ?? 'none'})`,
    );
  }
  return response;
};

export const runSmokeTest = async (options: SmokeOptions): Promise<SmokeResult> => {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;

  if (baseUrl.length === 0) throw new Error('SMOKE_BASE_URL is required');
  if ((options.email && !options.password) || (!options.email && options.password)) {
    throw new Error('SMOKE_EMAIL and SMOKE_PASSWORD must be provided together');
  }

  const ready = await expectStatus(fetchFn, baseUrl, 'GET', '/health/ready', {
    timeoutMs,
    expected: 200,
  });
  const readyBody = asRecord(ready.body, 'readiness response');
  if (readyBody.status !== 'ok') {
    throw new Error(`Readiness returned status=${String(readyBody.status)}`);
  }

  const suppliedEmail = options.email?.trim();
  const email =
    suppliedEmail && suppliedEmail.length > 0
      ? suppliedEmail
      : `smoke-${Date.now()}-${Math.random().toString(36).slice(2, 10)}@smoke.local`;
  const password = options.password ?? DEFAULT_PASSWORD;

  if (!suppliedEmail) {
    await expectStatus(fetchFn, baseUrl, 'POST', '/api/v1/auth/register', {
      body: { name: 'Smoke Test', email, password },
      timeoutMs,
      expected: 201,
    });
  }

  const login = await expectStatus(fetchFn, baseUrl, 'POST', '/api/v1/auth/login', {
    body: { email, password },
    timeoutMs,
    expected: 200,
  });
  const loginData = responseData(login.body, 'login');
  const tokens = asRecord(loginData.tokens, 'login tokens');
  const token = asString(tokens.accessToken, 'login access token');

  const org = await expectStatus(fetchFn, baseUrl, 'POST', '/api/v1/organizations', {
    token,
    body: { name: `Smoke Org ${Date.now()}-${Math.random().toString(36).slice(2, 7)}` },
    timeoutMs,
    expected: 201,
  });
  const organizationId = asString(responseData(org.body, 'organization').id, 'organization id');

  const project = await expectStatus(
    fetchFn,
    baseUrl,
    'POST',
    `/api/v1/organizations/${organizationId}/projects`,
    {
      token,
      body: { name: `Smoke Project ${Date.now()}` },
      timeoutMs,
      expected: 201,
    },
  );
  const projectId = asString(responseData(project.body, 'project').id, 'project id');

  const taskTitle = `Smoke Task ${Date.now()}`;
  const task = await expectStatus(fetchFn, baseUrl, 'POST', `/api/v1/projects/${projectId}/tasks`, {
    token,
    body: { title: taskTitle },
    timeoutMs,
    expected: 201,
  });
  const taskId = asString(responseData(task.body, 'task').id, 'task id');

  const readTask = await expectStatus(fetchFn, baseUrl, 'GET', `/api/v1/tasks/${taskId}`, {
    token,
    timeoutMs,
    expected: 200,
  });
  const readTaskData = responseData(readTask.body, 'task read');
  if (readTaskData.title !== taskTitle) {
    throw new Error(
      `GET /api/v1/tasks/${taskId} returned title=${String(readTaskData.title)}`,
    );
  }

  return {
    requestId: readTask.requestId,
    email,
    organizationId,
    projectId,
    taskId,
  };
};

const argValue = (name: string, fallback: string | undefined): string | undefined => {
  const args = process.argv.slice(2);
  const index = args.indexOf(`--${name}`);
  if (index !== -1 && args[index + 1] !== undefined) return args[index + 1];
  const inline = args.find((arg) => arg.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  return fallback;
};

const entry = process.argv[1];
const isMain = entry !== undefined && /(?:^|[\\/])smoke-test\.ts$/.test(entry);

if (isMain) {
  const baseUrl =
    argValue('base-url', process.env.SMOKE_BASE_URL) ?? 'http://localhost:4000';
  const email = argValue('email', process.env.SMOKE_EMAIL);
  const password = argValue('password', process.env.SMOKE_PASSWORD);

  runSmokeTest({ baseUrl, email, password })
    .then((result) => {
      console.log(
        `Smoke test passed: org=${result.organizationId} project=${result.projectId} ` +
          `task=${result.taskId} requestId=${result.requestId ?? 'none'}`,
      );
    })
    .catch((error: unknown) => {
      console.error(`Smoke test failed: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    });
}
