import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { app } from '../../app';
import { prisma } from '../../lib/prisma';
import { decryptWebhookSecret } from '../../shared/utils/webhook-secrets';
import {
  assertTestDatabase,
  createMember,
  createOrganization,
  createProject,
  createTask,
  registerAndLogin,
  TestUser,
  getTask,
  updateTask,
} from './helpers';

process.env.RATE_LIMIT_REGISTER_MAX = '1000';
process.env.RATE_LIMIT_LOGIN_MAX = '1000';

const bearer = (user: TestUser) => `Bearer ${user.token}`;
const webhooks = (organizationId: string) =>
  `/api/v1/organizations/${organizationId}/webhooks`;

describe('webhook outbox, encryption, and delivery history', () => {
  let owner: TestUser;

  beforeAll(async () => {
    assertTestDatabase();
    owner = await registerAndLogin('Webhook Outbox Owner');
  });

  it('writes one outbox event inside the task update transaction when moving to DONE', async () => {
    const org = await createOrganization(owner.token, `Outbox Task Org ${Date.now()}`);
    const project = await createProject(owner.token, org, 'Outbox Project');
    const taskId = await createTask(owner.token, project, 'Outbox Task');

    const toInProgress = await updateTask(owner.token, taskId, {
      status: 'IN_PROGRESS',
      version: 1,
    });
    expect(toInProgress.status).toBe(200);
    const toReview = await updateTask(owner.token, taskId, {
      status: 'IN_REVIEW',
      version: 2,
    });
    expect(toReview.status).toBe(200);

    const eventsBefore = await prisma.outboxEvent.count({ where: { organizationId: org } });
    // A stale DONE write rolls back and must not leave an outbox row behind.
    const stale = await updateTask(owner.token, taskId, { status: 'DONE', version: 2 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('STALE_VERSION');
    expect(await prisma.outboxEvent.count({ where: { organizationId: org } })).toBe(eventsBefore);

    const done = await updateTask(owner.token, taskId, { status: 'DONE', version: 3 });
    expect(done.status).toBe(200);

    const events = await prisma.outboxEvent.findMany({
      where: { organizationId: org, event: 'task.done' },
    });
    expect(events).toHaveLength(1);
    const [event] = events;
    expect(event.processedAt).toBeNull();
    expect(event.attempts).toBe(0);
    expect(event.payload).toMatchObject({
      event: 'task.done',
      organizationId: org,
      projectId: project,
      task: { id: taskId, title: 'Outbox Task' },
      actorId: owner.id,
    });
    expect(typeof (event.payload as { occurredAt: string }).occurredAt).toBe('string');

    const current = await getTask(owner.token, taskId);
    expect(current.status).toBe('DONE');
  });

  it('never stores plaintext webhook secrets at rest and re-encrypts on rotation', async () => {
    const org = await createOrganization(owner.token, `Hook Encrypt Org ${Date.now()}`);
    const created = await request(app)
      .post(webhooks(org))
      .set('authorization', bearer(owner))
      .send({ url: 'https://example.com/hooks/encrypted' });
    expect(created.status).toBe(201);
    const rawSecret = created.body.data.secret as string;
    const webhookId = created.body.data.id as string;

    const stored = await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: webhookId } });
    expect(stored.secretEncrypted).toBe(true);
    expect(stored.secret).toMatch(/^v1:/);
    expect(stored.secret).not.toContain(rawSecret);
    expect(decryptWebhookSecret(stored.secret)).toBe(rawSecret);

    const rotated = await request(app)
      .post(`${webhooks(org)}/${webhookId}/rotate-secret`)
      .set('authorization', bearer(owner));
    expect(rotated.status).toBe(200);
    const newSecret = rotated.body.data.secret as string;
    expect(newSecret).not.toBe(rawSecret);

    const afterRotation = await prisma.webhookEndpoint.findUniqueOrThrow({
      where: { id: webhookId },
    });
    expect(afterRotation.secret).not.toBe(stored.secret);
    expect(afterRotation.secret).not.toContain(newSecret);
    expect(decryptWebhookSecret(afterRotation.secret)).toBe(newSecret);
    expect(decryptWebhookSecret(afterRotation.secret)).not.toBe(rawSecret);
  });

  it('lists delivery history scoped to the endpoint with filters and pagination', async () => {
    const org = await createOrganization(owner.token, `Hook History Org ${Date.now()}`);
    const created = await request(app)
      .post(webhooks(org))
      .set('authorization', bearer(owner))
      .send({ url: 'https://example.com/hooks/history' });
    expect(created.status).toBe(201);
    const webhookId = created.body.data.id as string;
    const rawSecret = created.body.data.secret as string;

    const makeDelivery = (status: string, attempts: number) =>
      prisma.webhookDelivery.create({
        data: {
          endpointId: webhookId,
          event: 'task.done',
          payload: { event: 'task.done' },
          status,
          attempts,
          ...(status === 'SUCCESS' ? { deliveredAt: new Date(), responseStatus: 200 } : {}),
          ...(status === 'FAILED' ? { lastError: 'Webhook responded 500', responseStatus: 500 } : {}),
        },
      });
    const success = await makeDelivery('SUCCESS', 1);
    const failed = await makeDelivery('FAILED', 2);
    await makeDelivery('PENDING', 0);

    const historyUrl = `${webhooks(org)}/${webhookId}/deliveries`;
    const all = await request(app)
      .get(historyUrl)
      .set('authorization', bearer(owner));
    expect(all.status).toBe(200);
    expect(all.body.data.items).toHaveLength(3);
    expect(all.body.data.pagination).toMatchObject({
      page: 1,
      limit: 20,
      total: 3,
      totalPages: 1,
      hasNext: false,
      hasPrev: false,
    });
    expect(JSON.stringify(all.body)).not.toContain(rawSecret);
    expect(JSON.stringify(all.body)).not.toContain('secret');

    const failedOnly = await request(app)
      .get(`${historyUrl}?status=FAILED`)
      .set('authorization', bearer(owner));
    expect(failedOnly.status).toBe(200);
    expect(failedOnly.body.data.items).toHaveLength(1);
    expect(failedOnly.body.data.items[0]).toMatchObject({
      id: failed.id,
      status: 'FAILED',
      attempts: 2,
      responseStatus: 500,
      lastError: 'Webhook responded 500',
      outboxEventId: null,
    });

    const page = await request(app)
      .get(`${historyUrl}?page=1&limit=2&event=task.done`)
      .set('authorization', bearer(owner));
    expect(page.status).toBe(200);
    expect(page.body.data.items).toHaveLength(2);
    expect(page.body.data.pagination).toMatchObject({
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
      hasNext: true,
      hasPrev: false,
    });

    const successById = await prisma.webhookDelivery.findUnique({ where: { id: success.id } });
    expect(successById?.status).toBe('SUCCESS');

    expect((await request(app).get(`${historyUrl}?status=BOGUS`).set('authorization', bearer(owner))).status).toBe(400);
    expect((await request(app).get(`${historyUrl}?limit=101`).set('authorization', bearer(owner))).status).toBe(400);
    expect((await request(app).get(`${historyUrl}?event=other`).set('authorization', bearer(owner))).status).toBe(400);

    // RBAC and tenant scoping: non-managers 403, non-members 404, mismatched
    // org/endpoint pair and unknown/deleted endpoints 404.
    const admin = await createMember(owner.token, org, 'ADMIN');
    expect(
      (await request(app).get(historyUrl).set('authorization', bearer(admin))).status,
    ).toBe(200);

    for (const role of ['MANAGER', 'MEMBER', 'GUEST'] as const) {
      const user = await createMember(owner.token, org, role);
      expect(
        (await request(app).get(historyUrl).set('authorization', bearer(user))).status,
      ).toBe(403);
    }

    const outsider = await registerAndLogin('Webhook History Outsider');
    expect(
      (await request(app).get(historyUrl).set('authorization', bearer(outsider))).status,
    ).toBe(404);

    const otherOrg = await createOrganization(owner.token, `Hook History Other ${Date.now()}`);
    expect(
      (
        await request(app)
          .get(`${webhooks(otherOrg)}/${webhookId}/deliveries`)
          .set('authorization', bearer(owner))
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .get(`${webhooks(org)}/${randomUUID()}/deliveries`)
          .set('authorization', bearer(owner))
      ).status,
    ).toBe(404);

    const deleted = await request(app)
      .post(webhooks(org))
      .set('authorization', bearer(owner))
      .send({ url: 'https://example.com/hooks/deleted-history' });
    expect(deleted.status).toBe(201);
    const deletedId = deleted.body.data.id as string;
    expect(
      (await request(app).delete(`${webhooks(org)}/${deletedId}`).set('authorization', bearer(owner))).status,
    ).toBe(204);
    expect(
      (
        await request(app)
          .get(`${webhooks(org)}/${deletedId}/deliveries`)
          .set('authorization', bearer(owner))
      ).status,
    ).toBe(404);
  });
});
