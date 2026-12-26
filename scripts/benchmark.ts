/* eslint-disable no-console */
/**
 * Reusable HTTP load benchmark for the TaskFlow API.
 *
 * Provisions a fresh tenant + project with N tasks through the public API,
 * then runs closed-loop load against read endpoints using Node's built-in
 * `fetch`. Reports throughput and p50/p95/p99 latency so the same fixture can
 * be measured with `REDIS_ENABLED=false` vs `REDIS_ENABLED=true` (or against a
 * baseline commit) on the same machine.
 *
 * Usage:
 *   npx tsx scripts/benchmark.ts --base-url http://localhost:4000 \
 *     --tasks 1000 --concurrency 50 --duration 10 --warmup 3
 *
 * The target server must allow the setup writes and auth calls; for local
 * benchmarking start it with e.g.:
 *   PORT=4000 NODE_ENV=production LOG_LEVEL=error QUEUE_ENABLED=false \
 *   RATE_LIMIT_REGISTER_MAX=1000 RATE_LIMIT_LOGIN_MAX=1000 \
 *   RATE_LIMIT_WRITE_MAX=100000 REDIS_ENABLED=true node dist/server.js
 */

const args = process.argv.slice(2);

const argValue = (name: string, fallback: string): string => {
  const index = args.indexOf(`--${name}`);
  if (index !== -1 && args[index + 1] !== undefined) return args[index + 1];
  const inline = args.find((arg) => arg.startsWith(`--${name}=`));
  return inline ? inline.slice(name.length + 3) : fallback;
};

const baseUrl = argValue('base-url', process.env.BENCH_BASE_URL ?? 'http://localhost:4000').replace(
  /\/$/,
  '',
);
const taskCount = Number.parseInt(argValue('tasks', process.env.BENCH_TASKS ?? '1000'), 10);
const concurrency = Number.parseInt(
  argValue('concurrency', process.env.BENCH_CONCURRENCY ?? '50'),
  10,
);
const durationSeconds = Number.parseInt(
  argValue('duration', process.env.BENCH_DURATION ?? '10'),
  10,
);
const warmupSeconds = Number.parseInt(argValue('warmup', process.env.BENCH_WARMUP ?? '3'), 10);
const seedConcurrency = Number.parseInt(argValue('seed-concurrency', '20'), 10);
const jsonOutput = args.includes('--json');

interface Fixture {
  token: string;
  orgId: string;
  projectId: string;
}

interface PhaseResult {
  requests: number;
  errors: number;
  elapsedMs: number;
  latencies: number[];
}

interface BenchmarkRow {
  endpoint: string;
  requests: number;
  errors: number;
  rps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
}

const PASSWORD = 'Benchmark1';

interface ApiResponse {
  status: number;
  body: unknown;
}

const asRecord = (value: unknown, context: string): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${context}: expected an object`);
  }
  return value as Record<string, unknown>;
};

const asString = (value: unknown, context: string): string => {
  if (typeof value !== 'string') {
    throw new Error(`${context}: expected a string`);
  }
  return value;
};

const responseData = (body: unknown, context: string): Record<string, unknown> =>
  asRecord(asRecord(body, `${context} response`).data, `${context} data`);

const api = async (
  method: string,
  path: string,
  options: { token?: string; body?: unknown } = {},
): Promise<ApiResponse> => {
  const headers: Record<string, string> = {};
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['content-type'] = 'application/json';

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? (JSON.parse(text) as unknown) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body };
};

const expectStatus = async (
  method: string,
  path: string,
  options: { token?: string; body?: unknown; expected: number | number[] },
): Promise<unknown> => {
  const response = await api(method, path, options);
  const expected = Array.isArray(options.expected) ? options.expected : [options.expected];
  if (!expected.includes(response.status)) {
    throw new Error(
      `${method} ${path} expected ${expected.join('/')}, got ${response.status}: ${JSON.stringify(response.body)}`,
    );
  }
  return response.body;
};

const provision = async (): Promise<Fixture> => {
  const email = `benchmark-${Date.now()}-${Math.random().toString(36).slice(2)}@bench.local`;
  await expectStatus('POST', '/api/v1/auth/register', {
    body: { name: 'Benchmark User', email, password: PASSWORD },
    expected: 201,
  });
  const login = await expectStatus('POST', '/api/v1/auth/login', {
    body: { email, password: PASSWORD },
    expected: 200,
  });
  const loginData = responseData(login, 'login');
  const tokens = asRecord(loginData.tokens, 'login tokens');
  const token = asString(tokens.accessToken, 'login access token');

  const org = await expectStatus('POST', '/api/v1/organizations', {
    token,
    body: { name: `Benchmark Org ${Date.now()}-${Math.random().toString(36).slice(2, 6)}` },
    expected: 201,
  });
  const orgId = asString(responseData(org, 'organization creation').id, 'organization id');

  const project = await expectStatus('POST', `/api/v1/organizations/${orgId}/projects`, {
    token,
    body: { name: `Benchmark Project ${Date.now()}` },
    expected: 201,
  });
  const projectId = asString(responseData(project, 'project creation').id, 'project id');

  let next = 0;
  let seedError: unknown = null;
  const seedWorker = async (): Promise<void> => {
    while (seedError === null) {
      const index = next;
      next += 1;
      if (index >= taskCount) return;
      try {
        const response = await api('POST', `/api/v1/projects/${projectId}/tasks`, {
          token,
          body: { title: `Benchmark task ${index}` },
        });
        if (response.status !== 201) {
          seedError = new Error(
            `Seed task ${index} failed with ${response.status}: ${JSON.stringify(response.body)}`,
          );
          return;
        }
      } catch (error) {
        seedError = error;
        return;
      }
    }
  };

  await Promise.all(Array.from({ length: Math.max(1, seedConcurrency) }, () => seedWorker()));
  if (seedError !== null) throw seedError;

  return { token, orgId, projectId };
};

const runPhase = async (
  path: string,
  token: string,
  phaseConcurrency: number,
  seconds: number,
  record: boolean,
): Promise<PhaseResult> => {
  const latencies: number[] = [];
  let requests = 0;
  let errors = 0;
  const startedAt = performance.now();
  const deadline = startedAt + seconds * 1000;

  const worker = async (): Promise<void> => {
    while (performance.now() < deadline) {
      const requestStarted = performance.now();
      try {
        const response = await fetch(`${baseUrl}${path}`, {
          headers: { authorization: `Bearer ${token}` },
        });
        await response.arrayBuffer();
        if (!response.ok) errors += 1;
      } catch {
        errors += 1;
      }
      const latency = performance.now() - requestStarted;
      requests += 1;
      if (record) latencies.push(latency);
    }
  };

  await Promise.all(Array.from({ length: phaseConcurrency }, () => worker()));
  return { requests, errors, elapsedMs: performance.now() - startedAt, latencies };
};

const percentile = (sorted: number[], p: number): number => {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[index];
};

const round = (value: number, digits = 1): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const benchmarkPath = async (
  name: string,
  path: string,
  fixture: Fixture,
): Promise<BenchmarkRow> => {
  // Warmup populates caches (60s membership TTL, 300s metrics TTL) and JIT.
  const warmup = await runPhase(path, fixture.token, concurrency, warmupSeconds, false);
  if (warmup.errors > warmup.requests) {
    throw new Error(`Warmup failed for ${path}`);
  }
  const result = await runPhase(path, fixture.token, concurrency, durationSeconds, true);
  const sorted = [...result.latencies].sort((a, b) => a - b);
  return {
    endpoint: `${name}: GET ${path}`,
    requests: result.requests,
    errors: result.errors,
    rps: round(result.requests / (result.elapsedMs / 1000)),
    p50Ms: round(percentile(sorted, 50), 2),
    p95Ms: round(percentile(sorted, 95), 2),
    p99Ms: round(percentile(sorted, 99), 2),
  };
};

const main = async (): Promise<void> => {
  const health = await fetch(`${baseUrl}/health/live`).catch(() => null);
  if (health === null || !health.ok) {
    throw new Error(`API is not reachable at ${baseUrl}. Start the server first.`);
  }

  console.error(`Provisioning benchmark fixture (${taskCount} tasks) at ${baseUrl}...`);
  const fixture = await provision();
  console.error(
    `Fixture ready: org=${fixture.orgId} project=${fixture.projectId}; ` +
      `warmup=${warmupSeconds}s duration=${durationSeconds}s concurrency=${concurrency}`,
  );

  const targets: Array<[string, string]> = [
    ['projects list', `/api/v1/organizations/${fixture.orgId}/projects?limit=10`],
    ['labels list', `/api/v1/organizations/${fixture.orgId}/labels?limit=10`],
    ['project metrics', `/api/v1/projects/${fixture.projectId}/metrics`],
  ];

  const rows: BenchmarkRow[] = [];
  for (const [name, path] of targets) {
    const row = await benchmarkPath(name, path, fixture);
    rows.push(row);
  }

  if (jsonOutput) {
    console.log(JSON.stringify(rows, null, 2));
  } else {
    console.log('');
    console.log('Endpoint | Requests | Errors | req/s | p50 ms | p95 ms | p99 ms');
    console.log('--- | ---: | ---: | ---: | ---: | ---: | ---:');
    for (const row of rows) {
      console.log(
        `${row.endpoint} | ${row.requests} | ${row.errors} | ${row.rps} | ${row.p50Ms} | ${row.p95Ms} | ${row.p99Ms}`,
      );
    }
  }

  if (rows.some((row) => row.errors > 0)) process.exitCode = 1;
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
