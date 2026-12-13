import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import { app } from '../../app';
import { processWebhookJob } from '../../jobs/webhook.worker';
import { TaskDoneWebhookJob } from '../../jobs/webhook.job';
import { prisma } from '../../lib/prisma';
import { signWebhookPayload, verifyWebhookSignature } from '../../shared/utils/webhook-signature';
import {
  assertTestDatabase,
  createOrganization,
  registerAndLogin,
  TestUser,
} from './helpers';

// Registering the owner is the only auth call in this suite; a local `.env`
// may still set production-style limits.
process.env.RATE_LIMIT_REGISTER_MAX = '1000';
process.env.RATE_LIMIT_LOGIN_MAX = '1000';

interface CreatedEndpoint {
  id: string;
  organizationId: string;
  url: string;
  secret: string;
}

const createEndpoint = async (
  user: TestUser,
  organizationId: string,
  body: Record<string, unknown>,
): Promise<CreatedEndpoint> => {
  const res = await request(app)
    .post(`/api/v1/organizations/${organizationId}/webhooks`)
    .set('authorization', `Bearer ${user.token}`)
    .send(body);
  expect(res.status).toBe(201);
  return res.body.data as CreatedEndpoint;
};

const taskDoneJob = (data: TaskDoneWebhookJob, attemptsMade = 0): Job =>
  ({ name: 'task.done', data, attemptsMade }) as unknown as Job;

const jsonResponse = (body: string, status: number): Response => new Response(body, { status });

/**
 * Slice P3-10 acceptance: signed task.done delivery, delivery rows for success
 * and failure, and inactive endpoints skipped. No Redis or Worker is started;
 * the processor is called directly like the email-worker unit test.
 */
describe('webhook delivery worker', () => {
  let owner: TestUser;

  beforeAll(async () => {
    assertTestDatabase();
    owner = await registerAndLogin('Webhook Worker Owner');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('delivers a signed task.done event and records a SUCCESS delivery', async () => {
    const org = await createOrganization(owner.token, `Hook Worker Success ${Date.now()}`);
    const endpoint = await createEndpoint(owner, org, {
      url: 'https://example.com/hooks/task-done',
    });

    const fetchMock = vi
      .fn()
      .mockImplementation(() => Promise.resolve(jsonResponse('ok', 200)));
    vi.stubGlobal('fetch', fetchMock);

    const data: TaskDoneWebhookJob = {
      organizationId: org,
      projectId: 'project-1',
      taskId: 'task-1',
      title: 'Ship the webhook worker',
      actorId: owner.id,
    };

    await processWebhookJob(taskDoneJob(data));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(endpoint.url);
    expect(init.method).toBe('POST');

    const headers = init.headers as Record<string, string>;
    const timestamp = headers['x-taskflow-timestamp'];
    const body = init.body as string;

    expect(headers['content-type']).toBe('application/json');
    expect(headers['x-taskflow-event']).toBe('task.done');
    expect(headers['x-taskflow-delivery']).toBeTruthy();
    expect(headers['x-taskflow-signature']).toBe(
      `sha256=${signWebhookPayload(endpoint.secret, timestamp, body)}`,
    );
    expect(
      verifyWebhookSignature(
        endpoint.secret,
        timestamp,
        body,
        headers['x-taskflow-signature'].replace('sha256=', ''),
      ),
    ).toBe(true);

    expect(JSON.parse(body)).toMatchObject({
      event: 'task.done',
      organizationId: org,
      projectId: data.projectId,
      task: { id: data.taskId, title: data.title },
      actorId: owner.id,
    });

    const delivery = await prisma.webhookDelivery.findFirst({
      where: { endpointId: endpoint.id },
    });
    expect(delivery?.status).toBe('SUCCESS');
    expect(delivery?.responseStatus).toBe(200);
    expect(delivery?.attempts).toBe(1);
    expect(delivery?.deliveredAt).not.toBeNull();
  });

  it('records a FAILED delivery and rethrows when the endpoint errors', async () => {
    const org = await createOrganization(owner.token, `Hook Worker Failure ${Date.now()}`);
    const endpoint = await createEndpoint(owner, org, {
      url: 'https://example.com/hooks/failing',
    });

    const fetchMock = vi
      .fn()
      .mockImplementation(() => Promise.resolve(jsonResponse('boom', 500)));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      processWebhookJob(
        taskDoneJob({
          organizationId: org,
          projectId: 'project-2',
          taskId: 'task-2',
          title: 'Fail the webhook',
          actorId: owner.id,
        }),
      ),
    ).rejects.toThrow('1 webhook delivery attempt(s) failed');

    const delivery = await prisma.webhookDelivery.findFirst({
      where: { endpointId: endpoint.id },
    });
    expect(delivery?.status).toBe('FAILED');
    expect(delivery?.lastError).toBe('Webhook responded 500');
    expect(delivery?.attempts).toBe(1);
    expect(delivery?.responseStatus).toBe(500);
    expect(delivery?.responseBody).toBe('boom');
  });

  it('skips inactive and soft-deleted endpoints', async () => {
    const org = await createOrganization(owner.token, `Hook Worker Inactive ${Date.now()}`);
    const inactive = await createEndpoint(owner, org, {
      url: 'https://example.com/hooks/inactive',
      active: false,
    });
    const deleted = await createEndpoint(owner, org, {
      url: 'https://example.com/hooks/deleted',
    });
    await prisma.webhookEndpoint.update({
      where: { id: deleted.id },
      data: { deletedAt: new Date() },
    });

    const fetchMock = vi
      .fn()
      .mockImplementation(() => Promise.resolve(jsonResponse('ok', 200)));
    vi.stubGlobal('fetch', fetchMock);

    await processWebhookJob(
      taskDoneJob({
        organizationId: org,
        projectId: 'project-3',
        taskId: 'task-3',
        title: 'Nobody is listening',
        actorId: owner.id,
      }),
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      await prisma.webhookDelivery.count({
        where: { endpointId: { in: [inactive.id, deleted.id] } },
      }),
    ).toBe(0);
  });
});
