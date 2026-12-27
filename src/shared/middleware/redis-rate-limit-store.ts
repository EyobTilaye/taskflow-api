import type { ClientRateLimitInfo, Store } from 'express-rate-limit';
import Redis from 'ioredis';
import { redis } from '../../lib/redis';
import { ServiceUnavailableError } from '../types/errors';
import { logger } from '../utils/logger/logger';

/**
 * Atomic fixed-window counter: INCR creates the key, and the first hit sets
 * its expiry so a crash between commands cannot leave an immortal counter.
 * Returns { totalHits, ttlMs }.
 */
const INCREMENT_SCRIPT = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
return { current, ttl }
`;

const DECREMENT_SCRIPT = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
if current > 0 then
  redis.call('DECR', KEYS[1])
end
return 1
`;

/**
 * Redis-backed express-rate-limit store. Keys include a per-limiter prefix so
 * independent buckets (login/register/email/write) never collide.
 *
 * Every Redis error is logged and surfaced as 503 so protected endpoints fail
 * closed instead of silently allowing unlimited attempts.
 */
export class RedisRateLimitStore implements Store {
  public readonly localKeys = false;

  constructor(
    private readonly keyPrefix: string,
    private readonly windowMs: number,
    private readonly client: Redis = redis,
  ) {}

  private redisKey(key: string): string {
    return `${this.keyPrefix}${key}`;
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    try {
      const raw = (await this.client.eval(
        INCREMENT_SCRIPT,
        1,
        this.redisKey(key),
        String(this.windowMs),
      )) as [number | string, number | string];

      const totalHits = Number(raw[0]);
      const ttlMs = Number(raw[1]);
      return {
        totalHits,
        resetTime: new Date(Date.now() + (ttlMs > 0 ? ttlMs : this.windowMs)),
      };
    } catch (error) {
      logger.warn('Rate limit store error; rejecting request (fail-closed)', {
        message: (error as Error).message,
      });
      throw new ServiceUnavailableError('Rate limiting service unavailable');
    }
  }

  async decrement(key: string): Promise<void> {
    try {
      await this.client.eval(DECREMENT_SCRIPT, 1, this.redisKey(key));
    } catch (error) {
      logger.warn('Rate limit store error on decrement', {
        message: (error as Error).message,
      });
      throw new ServiceUnavailableError('Rate limiting service unavailable');
    }
  }

  async resetKey(key: string): Promise<void> {
    try {
      await this.client.del(this.redisKey(key));
    } catch (error) {
      logger.warn('Rate limit store error on reset', {
        message: (error as Error).message,
      });
      throw new ServiceUnavailableError('Rate limiting service unavailable');
    }
  }
}
