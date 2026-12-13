import { MembershipRole } from '@prisma/client';
import { redis } from '../../lib/redis';
import { config } from '../../config/env';
import { logger } from '../../shared/utils/logger/logger';
import * as repository from './organization.repository';

export interface CachedMembership {
  id: string;
  role: MembershipRole;
}

const membershipKey = (userId: string, organizationId: string) =>
  `membership:${organizationId}:${userId}`;
const organizationIndexKey = (organizationId: string) => `membership:org:${organizationId}`;

const safe = async (action: () => Promise<unknown>, message: string) => {
  try {
    await action();
  } catch (error) {
    logger.warn(message, { message: (error as Error).message });
  }
};

export const getMembership = async (
  userId: string,
  organizationId: string,
): Promise<CachedMembership | null> => {
  if (!config.redis.enabled) {
    const membership = await repository.getUserRole(userId, organizationId);
    return membership ? { id: membership.id, role: membership.role } : null;
  }

  try {
    const cached = await redis.get(membershipKey(userId, organizationId));
    if (cached) return JSON.parse(cached) as CachedMembership;
  } catch (error) {
    logger.warn('Membership cache read failed; falling back to Postgres', {
      message: (error as Error).message,
    });
  }

  const membership = await repository.getUserRole(userId, organizationId);
  if (!membership) return null; // Never cache a miss.

  const payload: CachedMembership = { id: membership.id, role: membership.role };
  await safe(async () => {
    await redis.set(
      membershipKey(userId, organizationId),
      JSON.stringify(payload),
      'EX',
      config.redis.membershipTtlSeconds,
    );
    await redis.sadd(organizationIndexKey(organizationId), userId);
    await redis.expire(organizationIndexKey(organizationId), config.redis.membershipTtlSeconds);
  }, 'Membership cache write failed');

  return payload;
};

export const invalidateMembership = async (
  userId: string,
  organizationId: string,
): Promise<void> => {
  if (!config.redis.enabled) return;
  await safe(async () => {
    await redis.del(membershipKey(userId, organizationId));
    await redis.srem(organizationIndexKey(organizationId), userId);
  }, 'Membership cache invalidation failed');
};

export const invalidateOrganizationMemberships = async (organizationId: string): Promise<void> => {
  if (!config.redis.enabled) return;
  await safe(async () => {
    const userIds = await redis.smembers(organizationIndexKey(organizationId));
    if (userIds.length > 0) {
      await redis.del(...userIds.map((userId) => membershipKey(userId, organizationId)));
    }
    await redis.del(organizationIndexKey(organizationId));
  }, 'Organization membership cache invalidation failed');
};
