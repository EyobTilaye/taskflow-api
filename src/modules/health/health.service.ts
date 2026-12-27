import { config } from '../../config/env';
import { prisma } from '../../lib/prisma';
import { pingRedis } from '../../lib/redis';
import { isDraining } from '../../shared/observability/lifecycle';
import { logger } from '../../shared/utils/logger/logger';

export interface ReadinessChecks {
  database: 'up' | 'down';
  redis: 'up' | 'down' | 'disabled';
  draining: boolean;
}

export interface ReadinessResult {
  status: 'ok' | 'error';
  checks: ReadinessChecks;
}

export const getLiveness = (): { status: 'ok' } => ({ status: 'ok' });

export const getReadiness = async (): Promise<ReadinessResult> => {
  let database: ReadinessChecks['database'] = 'up';

  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch (error) {
    database = 'down';
    logger.warn('Readiness check failed for the database', {
      message: (error as Error).message,
    });
  }

  const redis: ReadinessChecks['redis'] = !config.redis.enabled
    ? 'disabled'
    : (await pingRedis())
      ? 'up'
      : 'down';

  const draining = isDraining();
  const healthy = !draining && database === 'up' && redis !== 'down';

  return {
    status: healthy ? 'ok' : 'error',
    checks: { database, redis, draining },
  };
};
