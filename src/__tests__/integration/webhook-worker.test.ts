import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import { app } from '../../app';
import {
  dispatchOutboxEvent,
  processWebhookJob,
  sweepOutbox,
  type WebhookSender,
} from '../../jobs/webhook.worker';
import { prisma } from '../../lib/prisma';
import { signWebhookPayload, verifyWebhookSignature } from '../../shared/utils/webhook-signature';
import {
  assertTestDatabase,
  createOrganization,
  registerAndLogin,
  TestUser,
} from './helpers';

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

const createOutboxEvent = async (organizationId: string, overrides: Record<string, unknown> = {}) =>
  prisma.outboxEvent.create({
    data: {
      organizationId,
      event: 'task.done',
      payload: {
        event: 'task.done',
        organizationId,
        projectId: 'project-1',
        task: { id: 'task-1', title: 'Ship the webhook outbox' },
        actorId: 'actor-1',
        occurredAt: new Date().toISOString(),
      },
      ...overrides,
    },
  });

const recordSender = (
  response: { statusCode: number; body: string } = { statusCode: 200, body: 'ok' },
) => {
  const calls: Array<{ url: string; request: Parameters<WebhookSender>[1] }> = [];
  const send: WebhookSender = vi.fn(async (url, request) => {
    calls.push({ url, request });
    return response;
  });
  return { send, calls };
};

/**
 * Outbox delivery worker: signed task.done delivery, stable delivery ids
 * across retries, secret decryption at send time, and sweeper recovery.
 */
describe('webhook delivery worker', () => {
  let owner: TestUser;

  beforeAll(async () => {
    assertTestDatabase();
    owner = await registerAndLogin('Webhook Worker Owner');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('delivers a signed task.done event and marks the outbox row processed', async () => {
    const org = await createOrganization(owner.token, `Hook Worker Success ${Date.now()}`);
    const endpoint = await createEndpoint(owner, org, {
      url: 'https://example.com/hooks/task-done',
    });
    const outbox = await createOutboxEvent(org);
    const { send, calls } = recordSender();

    await dispatchOutboxEvent(outbox.id, { deps: { send } });

    expect(calls).toHaveLength(1);
    const [{ url, request }] = calls;
    expect(url).toBe(endpoint.url);
    expect(request.method).toBe('POST');
    expect(request.headers['content-type']).toBe('application/json');
    expect(request.headers['x-taskflow-event']).toBe('task.done');
    expect(request.headers['x-taskflow-timestamp']).toBeTruthy();
    expect(request.headers['x-taskflow-signature']).toBe(
      `sha256=${signWebhookPayload(
        endpoint.secret,
        request.headers['x-taskflow-timestamp'],
        request.body,
      )}`,
    );
    expect(
      verifyWebhookSignature(
        endpoint.secret,
        request.headers['x-taskflow-timestamp'],
        request.body,
        request.headers['x-taskflow-signature'].replace('sha256=', ''),
      ),
    ).toBe(true);
    expect(JSON.parse(request.body)).toMatchObject({
      event: 'task.done',
      organizationId: org,
      task: { id: 'task-1' },
    });

    const delivery = await prisma.webhookDelivery.findFirst({
      where: { endpointId: endpoint.id, outboxEventId: outbox.id },
    });
    expect(delivery?.status).toBe('SUCCESS');
    expect(delivery?.responseStatus).toBe(200);
    expect(delivery?.responseBody).toBe('ok');
    expect(delivery?.attempts).toBe(1);
    expect(delivery?.deliveredAt).not.toBeNull();
    expect(request.headers['x-taskflow-delivery']).toBe(delivery?.id);

    const processed = await prisma.outboxEvent.findUnique({ where: { id: outbox.id } });
    expect(processed?.processedAt).not.toBeNull();
    expect(processed?.attempts).toBe(1);
  });

  it('reuses the same delivery id and row across retries', async () => {
    const org = await createOrganization(owner.token, `Hook Worker Retry ${Date.now()}`);
    const endpoint = await createEndpoint(owner, org, {
      url: 'https://example.com/hooks/retry',
    });
    const outbox = await createOutboxEvent(org);
    const failing = recordSender({ statusCode: 500, body: 'boom' });

    await expect(
      dispatchOutboxEvent(outbox.id, { deps: { send: failing.send } }),
    ).rejects.toThrow('1 webhook delivery attempt(s) failed');

    const first = await prisma.webhookDelivery.findFirstOrThrow({
      where: { endpointId: endpoint.id, outboxEventId: outbox.id },
    });
    expect(first.status).toBe('FAILED');
    expect(first.attempts).toBe(1);
    expect(first.responseStatus).toBe(500);
    expect(first.lastError).toBe('Webhook responded 500');
    expect(failing.calls[0].request.headers['x-taskflow-delivery']).toBe(first.id);

    const pending = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: outbox.id } });
    expect(pending.processedAt).toBeNull();
    expect(pending.attempts).toBe(1);

    const succeeding = recordSender();
    await dispatchOutboxEvent(outbox.id, { deps: { send: succeeding.send } });

    const rows = await prisma.webhookDelivery.findMany({
      where: { endpointId: endpoint.id, outboxEventId: outbox.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(first.id);
    expect(rows[0].status).toBe('SUCCESS');
    expect(rows[0].attempts).toBe(2);
    expect(succeeding.calls[0].request.headers['x-taskflow-delivery']).toBe(first.id);

    const processed = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: outbox.id } });
    expect(processed.processedAt).not.toBeNull();
  });

  it('skips inactive and soft-deleted endpoints and marks the event processed', async () => {
    const org = await createOrganization(owner.token, `Hook Worker Inactive ${Date.now()}`);
    await createEndpoint(owner, org, {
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
    const outbox = await createOutboxEvent(org);
    const { send, calls } = recordSender();

    await dispatchOutboxEvent(outbox.id, { deps: { send } });

    expect(calls).toHaveLength(0);
    expect(
      await prisma.webhookDelivery.count({
        where: { endpointId: deleted.id, outboxEventId: outbox.id },
      }),
    ).toBe(0);
    expect(
      (await prisma.outboxEvent.findUniqueOrThrow({ where: { id: outbox.id } })).processedAt,
    ).not.toBeNull();
  });

  it('refuses legacy plaintext secrets instead of decrypting them', async () => {
    const org = await createOrganization(owner.token, `Hook Worker Legacy ${Date.now()}`);
    const endpoint = await prisma.webhookEndpoint.create({
      data: {
        organizationId: org,
        url: 'https://example.com/hooks/legacy',
        secret: 'plaintext-legacy-secret',
        secretEncrypted: false,
      },
    });
    const outbox = await createOutboxEvent(org);
    const { send, calls } = recordSender();

    await dispatchOutboxEvent(outbox.id, { deps: { send } });

    expect(calls).toHaveLength(0);
    const delivery = await prisma.webhookDelivery.findFirstOrThrow({
      where: { endpointId: endpoint.id, outboxEventId: outbox.id },
    });
    expect(delivery.status).toBe('FAILED');
    expect(delivery.lastError).toBe('Webhook secret is not encrypted');
  });

  it('sweeper claims aged unprocessed events and dispatches them', async () => {
    const org = await createOrganization(owner.token, `Hook Worker Sweep ${Date.now()}`);
    const endpoint = await createEndpoint(owner, org, {
      url: 'https://example.com/hooks/sweep',
    });
    const old = await prisma.outboxEvent.create({
      data: {
        organizationId: org,
        event: 'task.done',
        payload: {
          event: 'task.done',
          organizationId: org,
          projectId: 'p',
          task: { id: 't', title: 'Swept' },
          actorId: owner.id,
          occurredAt: new Date().toISOString(),
        },
        createdAt: new Date('2000-01-01T00:00:00.000Z'),
      },
    });
    const { send, calls } = recordSender();

    const claimed = await sweepOutbox(new Date(), 0, { send });
    expect(claimed).toBeGreaterThanOrEqual(1);
    expect(calls.some((call) => call.url === endpoint.url)).toBe(true);

    const processed = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: old.id } });
    expect(processed.processedAt).not.toBeNull();
    expect(processed.attempts).toBe(1);
    const delivery = await prisma.webhookDelivery.findFirstOrThrow({
      where: { outboxEventId: old.id, endpointId: endpoint.id },
    });
    expect(delivery.status).toBe('SUCCESS');
  });

  it('processes outbox.dispatch jobs and ignores unknown job names', async () => {
    const org = await createOrganization(owner.token, `Hook Worker Job ${Date.now()}`);
    const outbox = await createOutboxEvent(org); // no endpoints -> no network
    const job = {
      name: 'outbox.dispatch',
      data: { outboxEventId: outbox.id },
      attemptsMade: 0,
    } as unknown as Job;

    await processWebhookJob(job);

    expect(
      (await prisma.outboxEvent.findUniqueOrThrow({ where: { id: outbox.id } })).processedAt,
    ).not.toBeNull();

    const unknown = { name: 'other', data: {} } as unknown as Job;
    await expect(processWebhookJob(unknown)).resolves.toBeUndefined();
  });
});
