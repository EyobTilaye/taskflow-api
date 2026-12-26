import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../lib/prisma';
import { runMaintenanceCleanup } from '../../jobs/maintenance.job';
import { assertTestDatabase } from './helpers';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('maintenance cleanup', () => {
  beforeAll(() => {
    assertTestDatabase();
  });

  it('deletes expired auth tokens and rows past their retention windows', async () => {
    const now = new Date();
    const old = new Date(now.getTime() - 45 * DAY_MS);
    const user = await prisma.user.create({
      data: {
        name: 'Cleanup User',
        email: `${randomUUID()}@itest.local`,
        password: 'not-used',
      },
    });
    const org = await prisma.organization.create({
      data: { name: 'Cleanup Org', slug: `cleanup-${randomUUID()}` },
    });
    const endpoint = await prisma.webhookEndpoint.create({
      data: { organizationId: org.id, url: 'https://example.com/hook', secret: 'x' },
    });

    await prisma.authToken.create({
      data: {
        userId: user.id,
        type: 'VERIFY_EMAIL',
        tokenHash: randomUUID(),
        expiresAt: new Date(now.getTime() - 60_000),
      },
    });
    await prisma.refreshToken.create({
      data: {
        userId: user.id,
        familyId: randomUUID(),
        tokenHash: randomUUID(),
        expiresAt: old,
      },
    });
    await prisma.idempotencyKey.create({
      data: {
        userId: user.id,
        key: randomUUID(),
        method: 'POST',
        path: '/api/v1/organizations',
        requestHash: 'hash',
        statusCode: 201,
        responseBody: {},
        expiresAt: old,
      },
    });
    await prisma.webhookDelivery.create({
      data: {
        endpointId: endpoint.id,
        event: 'task.done',
        payload: {},
        createdAt: old,
      },
    });

    const result = await runMaintenanceCleanup(now);
    expect(result.authTokens).toBeGreaterThanOrEqual(1);
    expect(result.refreshTokens).toBeGreaterThanOrEqual(1);
    expect(result.idempotencyKeys).toBeGreaterThanOrEqual(1);
    expect(result.webhookDeliveries).toBeGreaterThanOrEqual(1);

    expect(
      await prisma.authToken.count({ where: { userId: user.id } }),
    ).toBe(0);
    expect(
      await prisma.refreshToken.count({ where: { userId: user.id } }),
    ).toBe(0);
    expect(
      await prisma.idempotencyKey.count({ where: { userId: user.id } }),
    ).toBe(0);
    expect(
      await prisma.webhookDelivery.count({ where: { endpointId: endpoint.id } }),
    ).toBe(0);
  });
});
