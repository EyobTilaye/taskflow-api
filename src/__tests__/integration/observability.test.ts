import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { app } from '../../app';
import { prisma } from '../../lib/prisma';
import { logger } from '../../shared/utils/logger/logger';
import { config } from '../../config/env';
import { renderMetrics } from '../../shared/observability/metrics';
import {
  assertTestDatabase,
  createOrganization,
  createProject,
  createTask,
  getTask,
  registerAndLogin,
  TestUser,
} from './helpers';

interface ActivityItem {
  action: string;
  entityId: string;
  requestId: string | null;
}

const requestIdOf = (meta: unknown): string | undefined =>
  (meta as { requestId?: string } | undefined)?.requestId;

describe('observability', () => {
  let owner: TestUser;
  let org: string;
  let project: string;

  beforeAll(async () => {
    assertTestDatabase();
    owner = await registerAndLogin('Observability Owner');
    org = await createOrganization(owner.token, `Observability Org ${Date.now()}`);
    project = await createProject(owner.token, org, 'Observability Project');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('echoes X-Request-Id in errors and records it on ActivityLog rows', async () => {
    const requestId = `trace-${randomUUID()}`;
    const task = await createTask(owner.token, project, 'Correlated Task');
    const current = await getTask(owner.token, task);

    const changed = await request(app)
      .patch(`/api/v1/tasks/${task}`)
      .set('authorization', `Bearer ${owner.token}`)
      .set('X-Request-Id', requestId)
      .send({ status: 'IN_PROGRESS', version: current.version });

    expect(changed.status).toBe(200);
    expect(changed.headers['x-request-id']).toBe(requestId);

    const activity = await request(app)
      .get(`/api/v1/organizations/${org}/activity`)
      .query({ entityId: task })
      .set('authorization', `Bearer ${owner.token}`);

    expect(activity.status).toBe(200);
    const entry = (activity.body.data.items as ActivityItem[]).find(
      (row) => row.entityId === task,
    );
    expect(entry).toBeDefined();
    expect(entry?.action).toBe('task.status_changed');
    expect(entry?.requestId).toBe(requestId);

    const missing = await request(app).get('/api/v1/does-not-exist').set('X-Request-Id', requestId);
    expect(missing.status).toBe(404);
    expect(missing.headers['x-request-id']).toBe(requestId);
    expect(missing.body.requestId).toBe(requestId);
  });

  it('correlates failing and business logs with the request context', async () => {
    const errorSpy = vi.spyOn(logger, 'error');
    const infoSpy = vi.spyOn(logger, 'info');

    const errorRequestId = `trace-${randomUUID()}`;
    const failed = await request(app)
      .get('/api/v1/organizations/00000000-0000-0000-0000-000000000000')
      .set('authorization', 'Bearer not-a-token')
      .set('X-Request-Id', errorRequestId);

    expect(failed.status).toBe(401);
    expect(errorSpy.mock.calls.some(([, meta]) => requestIdOf(meta) === errorRequestId)).toBe(true);

    const businessRequestId = `trace-${randomUUID()}`;
    const created = await request(app)
      .post(`/api/v1/organizations/${org}/projects`)
      .set('authorization', `Bearer ${owner.token}`)
      .set('X-Request-Id', businessRequestId)
      .send({ name: `Log Project ${randomUUID().slice(0, 8)}` });

    expect(created.status).toBe(201);
    expect(
      infoSpy.mock.calls.some(([message]) => String(message).includes('Project created:')),
    ).toBe(true);
  });

  it('keeps /metrics token-protected and records HTTP and auth-failure metrics', async () => {
    const unauthenticated = await request(app).get('/metrics');
    if (config.observability.metrics.token) {
      expect(unauthenticated.status).toBe(401);
      const authorized = await request(app)
        .get('/metrics')
        .set('authorization', `Bearer ${config.observability.metrics.token}`);
      expect(authorized.status).toBe(200);
      expect(authorized.text).toContain('taskflow_http_requests_total');
    } else {
      expect(unauthenticated.status).toBe(404);
    }

    const health = await request(app).get('/health/live');
    expect(health.status).toBe(200);

    const failedLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: `missing-${randomUUID()}@example.com`, password: 'wrong-password' });
    expect(failedLogin.status).toBe(401);

    const metrics = renderMetrics();
    expect(metrics).toContain(
      'taskflow_http_requests_total{method="GET",route="/health/live",status="200"}',
    );
    expect(metrics).toContain('taskflow_auth_failures_total{reason="invalid_credentials"}');
  });

  it('replays member invitations without creating a second membership', async () => {
    const invitee = await registerAndLogin('Invited User');
    const key = randomUUID();
    const body = { email: invitee.email, role: 'MEMBER' };

    const first = await request(app)
      .post(`/api/v1/organizations/${org}/members`)
      .set('authorization', `Bearer ${owner.token}`)
      .set('Idempotency-Key', key)
      .send(body);

    expect(first.status).toBe(201);
    const membershipId = first.body.data.id as string;
    expect(membershipId).toBeDefined();

    const replay = await request(app)
      .post(`/api/v1/organizations/${org}/members`)
      .set('authorization', `Bearer ${owner.token}`)
      .set('Idempotency-Key', key)
      .send(body);

    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.data.id).toBe(membershipId);

    const memberships = await prisma.membership.findMany({
      where: { organizationId: org, userId: invitee.id },
    });
    expect(memberships).toHaveLength(1);
  });
});
