import request from 'supertest';
import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { app } from '../../app';
import { prisma } from '../../lib/prisma';
import { signWebhookPayload, verifyWebhookSignature } from '../../shared/utils/webhook-signature';
import {
  assertTestDatabase,
  createMember,
  createOrganization,
  registerAndLogin,
  TestUser,
} from './helpers';

const bearer = (user: TestUser) => `Bearer ${user.token}`;
const endpoints = (organizationId: string) =>
  `/api/v1/organizations/${organizationId}/webhooks`;

// The limiter reads these getters per request. This suite registers several
// fixtures, and a local `.env` may set production-style auth limits.
process.env.RATE_LIMIT_REGISTER_MAX = '1000';
process.env.RATE_LIMIT_LOGIN_MAX = '1000';

const createWebhook = (
  user: TestUser,
  organizationId: string,
  body: Record<string, unknown>,
) =>
  request(app)
    .post(endpoints(organizationId))
    .set('authorization', bearer(user))
    .send(body);

const listWebhooks = (user: TestUser, organizationId: string, query = '') =>
  request(app)
    .get(`${endpoints(organizationId)}${query}`)
    .set('authorization', bearer(user));

const updateWebhook = (
  user: TestUser,
  organizationId: string,
  webhookId: string,
  body: Record<string, unknown>,
) =>
  request(app)
    .patch(`${endpoints(organizationId)}/${webhookId}`)
    .set('authorization', bearer(user))
    .send(body);

const deleteWebhook = (user: TestUser, organizationId: string, webhookId: string) =>
  request(app)
    .delete(`${endpoints(organizationId)}/${webhookId}`)
    .set('authorization', bearer(user));

const rotateWebhook = (user: TestUser, organizationId: string, webhookId: string) =>
  request(app)
    .post(`${endpoints(organizationId)}/${webhookId}/rotate-secret`)
    .set('authorization', bearer(user));

const SECRET_PATTERN = /^[0-9a-f]{64}$/;

/**
 * Slice P3-9 acceptance: endpoint CRUD, one-time secrets, rotation, soft delete,
 * RBAC, cross-tenant 404s, and audit rows.
 */
describe('webhook endpoints', () => {
  let owner: TestUser;
  let admin: TestUser;
  let manager: TestUser;
  let member: TestUser;
  let guest: TestUser;
  let outsider: TestUser;
  let org: string;

  beforeAll(async () => {
    assertTestDatabase();
    owner = await registerAndLogin('Webhook Owner');
    org = await createOrganization(owner.token, `Webhooks Org ${Date.now()}`);

    admin = await createMember(owner.token, org, 'ADMIN');
    manager = await createMember(owner.token, org, 'MANAGER');
    member = await createMember(owner.token, org, 'MEMBER');
    guest = await createMember(owner.token, org, 'GUEST');
    outsider = await registerAndLogin('Webhook Outsider');
  });

  it('creates an endpoint with a one-time secret and validates input', async () => {
    const created = await createWebhook(owner, org, {
      url: 'https://example.com/hooks/taskflow',
    });

    expect(created.status).toBe(201);
    expect(created.headers.location).toBe(
      `/api/v1/organizations/${org}/webhooks/${created.body.data.id}`,
    );
    expect(created.body.data).toMatchObject({
      organizationId: org,
      url: 'https://example.com/hooks/taskflow',
      events: ['task.done'],
      active: true,
    });
    expect(created.body.data.secret).toMatch(SECRET_PATTERN);

    const byAdmin = await createWebhook(admin, org, {
      url: 'https://example.com/hooks/admin',
      active: false,
    });
    expect(byAdmin.status).toBe(201);
    expect(byAdmin.body.data.active).toBe(false);
    expect(byAdmin.body.data.secret).not.toBe(created.body.data.secret);

    expect((await createWebhook(owner, org, { url: 'not-a-url' })).status).toBe(400);
    expect(
      (await createWebhook(owner, org, { url: 'https://example.com', events: [] })).status,
    ).toBe(400);
    expect(
      (await createWebhook(owner, org, { url: 'https://example.com', events: ['task.created'] }))
        .status,
    ).toBe(400);
    expect(
      (await createWebhook(owner, org, { url: 'https://example.com', unknown: true })).status,
    ).toBe(400);

    // Webhook destinations are tenant-controlled, so only public http(s) URLs.
    for (const url of [
      'file:///etc/passwd',
      'ftp://example.com/hook',
      'http://localhost:3000/hook',
      'http://127.0.0.1/hook',
      'http://169.254.169.254/latest/meta-data',
      'http://10.0.0.5/hook',
      'http://[::1]/hook',
    ]) {
      expect((await createWebhook(owner, org, { url })).status).toBe(400);
    }
  });

  it('lists endpoints without exposing secrets and paginates', async () => {
    const pageOrg = await createOrganization(owner.token, `Webhooks Page ${Date.now()}`);

    for (const suffix of ['one', 'two', 'three']) {
      expect(
        (
          await createWebhook(owner, pageOrg, {
            url: `https://example.com/hooks/${suffix}`,
          })
        ).status,
      ).toBe(201);
    }

    const first = await listWebhooks(owner, pageOrg, '?page=1&limit=2');
    expect(first.status).toBe(200);
    expect(first.body.data.items).toHaveLength(2);
    expect(first.body.data.pagination).toMatchObject({
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
      hasNext: true,
      hasPrev: false,
    });

    const items = first.body.data.items as Array<Record<string, unknown>>;
    expect(items.every((item) => !('secret' in item))).toBe(true);
    expect(items.every((item) => !('deletedAt' in item))).toBe(true);

    const second = await listWebhooks(owner, pageOrg, '?page=2&limit=2');
    expect(second.status).toBe(200);
    expect(second.body.data.items).toHaveLength(1);
    expect(second.body.data.pagination).toMatchObject({
      page: 2,
      hasNext: false,
      hasPrev: true,
    });

    expect((await listWebhooks(owner, pageOrg, '?limit=101')).status).toBe(400);
  });

  it('updates url, events, and active state', async () => {
    const updateOrg = await createOrganization(owner.token, `Webhooks Update ${Date.now()}`);
    const created = await createWebhook(owner, updateOrg, {
      url: 'https://example.com/hooks/original',
    });
    expect(created.status).toBe(201);
    const webhookId = created.body.data.id as string;

    const updated = await updateWebhook(owner, updateOrg, webhookId, {
      url: 'https://example.com/hooks/updated',
      events: ['task.done'],
      active: false,
    });

    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({
      id: webhookId,
      url: 'https://example.com/hooks/updated',
      events: ['task.done'],
      active: false,
    });
    expect(updated.body.data).not.toHaveProperty('secret');

    expect((await updateWebhook(owner, updateOrg, webhookId, {})).status).toBe(400);
    expect(
      (await updateWebhook(owner, updateOrg, webhookId, { url: 'nope' })).status,
    ).toBe(400);
    expect(
      (await updateWebhook(owner, updateOrg, webhookId, { events: ['task.updated'] })).status,
    ).toBe(400);
  });

  it('rotates the secret and invalidates the old one', async () => {
    const rotateOrg = await createOrganization(owner.token, `Webhooks Rotate ${Date.now()}`);
    const created = await createWebhook(owner, rotateOrg, {
      url: 'https://example.com/hooks/rotate',
    });
    expect(created.status).toBe(201);
    const webhookId = created.body.data.id as string;
    const oldSecret = created.body.data.secret as string;

    const rotated = await rotateWebhook(owner, rotateOrg, webhookId);
    expect(rotated.status).toBe(200);
    expect(rotated.body.data.id).toBe(webhookId);
    expect(rotated.body.data.secret).toMatch(SECRET_PATTERN);
    expect(rotated.body.data.secret).not.toBe(oldSecret);

    const timestamp = Math.floor(Date.now() / 1000).toString();
    const body = JSON.stringify({ event: 'task.done' });
    const signature = signWebhookPayload(rotated.body.data.secret, timestamp, body);

    expect(verifyWebhookSignature(rotated.body.data.secret, timestamp, body, signature)).toBe(true);
    expect(verifyWebhookSignature(oldSecret, timestamp, body, signature)).toBe(false);

    const persisted = await prisma.webhookEndpoint.findUnique({ where: { id: webhookId } });
    expect(persisted?.secretEncrypted).toBe(true);
    expect(persisted?.secret).not.toBe(rotated.body.data.secret);
    expect(persisted?.secret).toMatch(/^v1:/);
  });

  it('soft deletes an endpoint, hides it, and treats it as missing', async () => {
    const deleteOrg = await createOrganization(owner.token, `Webhooks Delete ${Date.now()}`);
    const created = await createWebhook(owner, deleteOrg, {
      url: 'https://example.com/hooks/delete',
    });
    expect(created.status).toBe(201);
    const webhookId = created.body.data.id as string;

    expect((await deleteWebhook(owner, deleteOrg, webhookId)).status).toBe(204);

    const list = await listWebhooks(owner, deleteOrg);
    expect(list.status).toBe(200);
    expect(
      (list.body.data.items as Array<{ id: string }>).some((item) => item.id === webhookId),
    ).toBe(false);

    expect((await updateWebhook(owner, deleteOrg, webhookId, { active: true })).status).toBe(404);
    expect((await rotateWebhook(owner, deleteOrg, webhookId)).status).toBe(404);
    expect((await deleteWebhook(owner, deleteOrg, webhookId)).status).toBe(404);

    const persisted = await prisma.webhookEndpoint.findUnique({ where: { id: webhookId } });
    expect(persisted?.deletedAt).not.toBeNull();
  });

  it('allows the same URL in another organization', async () => {
    const firstOrg = await createOrganization(owner.token, `Webhooks Same A ${Date.now()}`);
    const secondOrg = await createOrganization(owner.token, `Webhooks Same B ${Date.now()}`);
    const url = 'https://example.com/hooks/shared';

    const first = await createWebhook(owner, firstOrg, { url });
    const second = await createWebhook(owner, secondOrg, { url });

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.data.id).not.toBe(first.body.data.id);
    expect(second.body.data.organizationId).toBe(secondOrg);
  });

  it('enforces RBAC and tenant isolation', async () => {
    const created = await createWebhook(owner, org, {
      url: 'https://example.com/hooks/rbac',
    });
    expect(created.status).toBe(201);
    const webhookId = created.body.data.id as string;

    for (const forbidden of [manager, member, guest]) {
      expect((await listWebhooks(forbidden, org)).status).toBe(403);
      expect(
        (await createWebhook(forbidden, org, { url: 'https://example.com/hooks/denied' }))
          .status,
      ).toBe(403);
      expect((await updateWebhook(forbidden, org, webhookId, { active: true })).status).toBe(
        403,
      );
      expect((await rotateWebhook(forbidden, org, webhookId)).status).toBe(403);
      expect((await deleteWebhook(forbidden, org, webhookId)).status).toBe(403);
    }

    expect((await listWebhooks(outsider, org)).status).toBe(404);
    expect(
      (await createWebhook(outsider, org, { url: 'https://example.com/hooks/intruder' }))
        .status,
    ).toBe(404);
    expect((await updateWebhook(outsider, org, webhookId, { active: true })).status).toBe(404);
    expect((await rotateWebhook(outsider, org, webhookId)).status).toBe(404);
    expect((await deleteWebhook(outsider, org, webhookId)).status).toBe(404);

    const otherOrg = await createOrganization(owner.token, `Webhooks Foreign ${Date.now()}`);
    const foreign = await createWebhook(owner, otherOrg, {
      url: 'https://example.com/hooks/foreign',
    });
    expect(foreign.status).toBe(201);
    const foreignId = foreign.body.data.id as string;

    expect((await updateWebhook(owner, org, foreignId, { active: true })).status).toBe(404);
    expect((await rotateWebhook(owner, org, foreignId)).status).toBe(404);
    expect((await deleteWebhook(owner, org, foreignId)).status).toBe(404);

    const unknown = randomUUID();
    expect((await updateWebhook(owner, org, unknown, { active: true })).status).toBe(404);
    expect((await rotateWebhook(owner, org, unknown)).status).toBe(404);
    expect((await deleteWebhook(owner, org, unknown)).status).toBe(404);
  });

  it('writes one audit row per mutation with the webhook entity type', async () => {
    const auditOrg = await createOrganization(owner.token, `Webhooks Audit ${Date.now()}`);
    const created = await createWebhook(owner, auditOrg, {
      url: 'https://example.com/hooks/audited',
    });
    expect(created.status).toBe(201);
    const webhookId = created.body.data.id as string;

    const createdRow = await prisma.activityLog.findFirst({
      where: {
        organizationId: auditOrg,
        entityType: 'webhook',
        entityId: webhookId,
        action: 'webhook.created',
      },
    });
    expect(createdRow?.actorId).toBe(owner.id);
    expect(createdRow?.metadata).toEqual({
      url: 'https://example.com/hooks/audited',
      events: ['task.done'],
    });

    const updatedUrl = 'https://example.com/hooks/audited-v2';
    expect((await updateWebhook(owner, auditOrg, webhookId, { url: updatedUrl })).status).toBe(200);
    const updatedRow = await prisma.activityLog.findFirst({
      where: {
        organizationId: auditOrg,
        entityType: 'webhook',
        entityId: webhookId,
        action: 'webhook.updated',
      },
    });
    expect(updatedRow?.metadata).toEqual({ changes: ['url'] });

    expect((await rotateWebhook(owner, auditOrg, webhookId)).status).toBe(200);
    const rotatedRow = await prisma.activityLog.findFirst({
      where: {
        organizationId: auditOrg,
        entityType: 'webhook',
        entityId: webhookId,
        action: 'webhook.secret_rotated',
      },
    });
    expect(rotatedRow?.actorId).toBe(owner.id);

    expect((await deleteWebhook(owner, auditOrg, webhookId)).status).toBe(204);
    const deletedRow = await prisma.activityLog.findFirst({
      where: {
        organizationId: auditOrg,
        entityType: 'webhook',
        entityId: webhookId,
        action: 'webhook.deleted',
      },
    });
    expect(deletedRow?.metadata).toEqual({ url: updatedUrl });

    expect(
      await prisma.activityLog.count({
        where: { organizationId: auditOrg, entityType: 'webhook', entityId: webhookId },
      }),
    ).toBe(4);

    // The activity filter accepts the same entity types the services write.
    const filtered = await request(app)
      .get(`/api/v1/organizations/${auditOrg}/activity?entityType=webhook`)
      .set('authorization', bearer(owner));
    expect(filtered.status).toBe(200);
    expect(filtered.body.data.items).toHaveLength(4);
    expect(
      filtered.body.data.items.every((item: { entityType: string }) => item.entityType === 'webhook'),
    ).toBe(true);
  });
});
