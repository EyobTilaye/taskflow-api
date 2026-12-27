import Redis from 'ioredis';
import { config } from '../config/env';
import { logger } from '../shared/utils/logger/logger';
import { recordRedisError } from '../shared/observability/metrics';

/**
 * Shared cache connection. `enableOfflineQueue: false` makes a Redis outage
 * fail fast instead of buffering commands; callers fall back to Postgres.
 */
export const redis = new Redis(config.redis.url, {
  lazyConnect: true,
  maxRetriesPerRequest: 2,
  enableOfflineQueue: false,
  retryStrategy: (times) => Math.min(times * 200, 2000),
});

redis.on('error', (error) => {
  recordRedisError('cache');
  logger.warn('Redis connection error', { message: error.message });
});

export const connectRedis = async (): Promise<void> => {
  if (!config.redis.enabled) return;
  if (redis.status === 'wait') {
    try {
      await redis.connect();
    } catch (error) {
      // The API must still start: cache calls fall back to Postgres.
      logger.warn('Redis unavailable at startup; continuing without cache', {
        message: (error as Error).message,
      });
    }
  }
};

export const pingRedis = async (): Promise<boolean> => {
  if (!config.redis.enabled) return true;
  try {
    // A readiness probe is also the first cache touch in tests and workers
    // that never call `connectRedis`; establish the lazy connection first.
    if (redis.status === 'wait') await redis.connect();
    return (await redis.ping()) === 'PONG';
  } catch {
    return false;
  }
};

export const closeRedis = async (): Promise<void> => {
  if (redis.status === 'end') return;
  try {
    await redis.quit();
  } catch {
    redis.disconnect();
  }
};

/**
 * BullMQ requires `maxRetriesPerRequest: null` on its connections. Give every
 * queue/worker its own connection so a blocked worker cannot stall the cache.
 */
export const createBullConnection = (): Redis => {
  const connection = new Redis(config.redis.url, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
  connection.on('error', (error) => {
    recordRedisError('queue');
    logger.warn('BullMQ Redis connection error', { message: error.message });
  });
  return connection;
};
