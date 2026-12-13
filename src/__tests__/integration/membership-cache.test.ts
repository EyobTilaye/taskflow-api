import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../app';
import { config } from '../../config/env';
import { closeRedis, connectRedis, redis } from '../../lib/redis';
import { getMembership } from '../../modules/organization/membership.cache';
import * as organizationRepository from '../../modules/organization/organization.repository';
import {
  assertTestDatabase,
  createMember,
  createOrganization,
  registerAndLogin,
  TestUser,
} from './helpers';

// This suite registers several members; a local `.env` may set
// production-style auth limits.
process.env.RATE_LIMIT_REGISTER_MAX = '1000';
process.env.RATE_LIMIT_LOGIN_MAX = '1000';

/**
 * Slice P3-3: the membership cache must accelerate reads without weakening
 * tenant isolation. These tests prove cache hits, invalidation on every
 * membership mutation, no negative caching, and a Postgres fallback when Redis
 * is unavailable. Skipped when Redis is not configured (laptop without Docker).
 */
const describeWithRedis = describe.skipIf(!process.env.REDIS_URL || !config.redis.enabled);

describeWithRedis('membership cache', () => {
  let owner: TestUser;

  const bearer = (user: TestUser) => `Bearer ${user.token}`;

  const clearMembershipKeys = async () => {
    const keys = await redis.keys('membership:*');
    if (keys.length > 0) await redis.del(...keys);
  };

  beforeAll(async () => {
    assertTestDatabase();
    // `src/lib/redis.ts` connects lazily and the API server entrypoint is not
    // used in tests, so establish the connection before the first cache call.
    await connectRedis();
    owner = await registerAndLogin('Cache Owner');
  });

  beforeEach(async () => {
    await clearMembershipKeys();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await closeRedis();
  });

  it('serves a cached membership without hitting Postgres again', async () => {
    const org = await createOrganization(owner.token);
    const member = await createMember(owner.token, org, 'MEMBER');

    // Install the spy after the invite so only the direct cache reads count.
    const repositorySpy = vi.spyOn(organizationRepository, 'getUserRole');

    const first = await getMembership(member.id, org);
    const second = await getMembership(member.id, org);

    expect(first).toEqual({ id: expect.any(String), role: 'MEMBER' });
    expect(second).toEqual({ id: expect.any(String), role: 'MEMBER' });
    expect(repositorySpy).toHaveBeenCalledTimes(1);
  });

  it('invalidates the cache when a member role changes', async () => {
    const org = await createOrganization(owner.token);
    const member = await createMember(owner.token, org, 'MEMBER');

    // Prime the cache: without priming, the assertion below could pass just by
    // reading Postgres and would not prove invalidation.
    expect((await getMembership(member.id, org))?.role).toBe('MEMBER');

    const updated = await request(app)
      .put(`/api/v1/organizations/${org}/members/${member.id}/role`)
      .set('authorization', bearer(owner))
      .send({ role: 'ADMIN' });
    expect(updated.status).toBe(200);

    expect((await getMembership(member.id, org))?.role).toBe('ADMIN');
  });

  it('invalidates the cache when a member is removed', async () => {
    const org = await createOrganization(owner.token);
    const member = await createMember(owner.token, org, 'MEMBER');

    expect(await getMembership(member.id, org)).not.toBeNull();

    const removed = await request(app)
      .delete(`/api/v1/organizations/${org}/members/${member.id}`)
      .set('authorization', bearer(owner));
    expect(removed.status).toBe(204);

    expect(await getMembership(member.id, org)).toBeNull();
  });

  it('never caches a missing membership (no negative caching)', async () => {
    const org = await createOrganization(owner.token);
    const stranger = await registerAndLogin('Cache Stranger');
    const repositorySpy = vi.spyOn(organizationRepository, 'getUserRole');

    expect(await getMembership(stranger.id, org)).toBeNull();
    expect(await getMembership(stranger.id, org)).toBeNull();

    // A miss must always reach Postgres; otherwise a newly invited user would
    // be denied until the TTL expires.
    expect(repositorySpy).toHaveBeenCalledTimes(2);
    expect(await redis.get(`membership:${org}:${stranger.id}`)).toBeNull();
  });

  it('falls back to Postgres when Redis reads fail', async () => {
    const org = await createOrganization(owner.token);
    vi.spyOn(redis, 'get').mockRejectedValueOnce(new Error('redis down'));

    expect(await getMembership(owner.id, org)).toEqual({
      id: expect.any(String),
      role: 'OWNER',
    });
  });
});
