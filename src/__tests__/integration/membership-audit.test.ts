import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../app';
import { prisma } from '../../lib/prisma';
import {
  assertTestDatabase,
  createMember,
  createOrganization,
  getActivity,
  registerAndLogin,
  TestUser,
} from './helpers';

// This suite registers a few users; a local `.env` may set production-style
// auth limits.
process.env.RATE_LIMIT_REGISTER_MAX = '1000';
process.env.RATE_LIMIT_LOGIN_MAX = '1000';

const bearer = (user: TestUser) => `Bearer ${user.token}`;

/**
 * Membership mutations are audited in the same transaction as the row change,
 * matching the task/comment/label/webhook audit contract.
 */
describe('membership audit logging', () => {
  let owner: TestUser;
  let member: TestUser;
  let org: string;

  beforeAll(async () => {
    assertTestDatabase();
    owner = await registerAndLogin('Membership Audit Owner');
    org = await createOrganization(owner.token, `Membership Audit ${Date.now()}`);
    member = await createMember(owner.token, org, 'MEMBER');
  });

  afterAll(async () => {
    await prisma.activityLog.deleteMany({ where: { organizationId: org } });
  });

  it('records a role change with before/after metadata', async () => {
    const membership = await prisma.membership.findUniqueOrThrow({
      where: { userId_organizationId: { userId: member.id, organizationId: org } },
    });

    const res = await request(app)
      .put(`/api/v1/organizations/${org}/members/${member.id}/role`)
      .set('authorization', bearer(owner))
      .send({ role: 'ADMIN' });
    expect(res.status).toBe(200);

    const row = await prisma.activityLog.findFirst({
      where: { organizationId: org, action: 'membership.role_updated' },
    });
    expect(row?.entityType).toBe('membership');
    expect(row?.entityId).toBe(membership.id);
    expect(row?.actorId).toBe(owner.id);
    expect(row?.metadata).toEqual({ userId: member.id, from: 'MEMBER', to: 'ADMIN' });
  });

  it('records a removal with the previous role', async () => {
    const membership = await prisma.membership.findUniqueOrThrow({
      where: { userId_organizationId: { userId: member.id, organizationId: org } },
    });

    const res = await request(app)
      .delete(`/api/v1/organizations/${org}/members/${member.id}`)
      .set('authorization', bearer(owner));
    expect(res.status).toBe(204);

    const row = await prisma.activityLog.findFirst({
      where: { organizationId: org, action: 'membership.removed' },
    });
    expect(row?.entityType).toBe('membership');
    expect(row?.entityId).toBe(membership.id);
    expect(row?.actorId).toBe(owner.id);
    expect(row?.metadata).toEqual({ userId: member.id, role: 'ADMIN' });

    const activity = await getActivity(owner.token, org);
    expect(activity.items.map((item) => item.action)).toEqual(
      expect.arrayContaining([
        'membership.invited',
        'membership.role_updated',
        'membership.removed',
      ]),
    );
  });
});
