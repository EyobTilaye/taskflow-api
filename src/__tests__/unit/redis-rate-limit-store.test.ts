import { describe, expect, it, vi } from 'vitest';
import type Redis from 'ioredis';
import { RedisRateLimitStore } from '../../shared/middleware/redis-rate-limit-store';
import { ServiceUnavailableError } from '../../shared/types/errors';

describe('RedisRateLimitStore', () => {
  it('shares a counter across independent store instances', async () => {
    const calls: string[][] = [];
    const fakeClient = (hits: number[]) =>
      ({
        eval: vi.fn(async (_script: string, _keys: number, key: string, ttl: string) => {
          calls.push([key, ttl]);
          hits[0] += 1;
          return [hits[0], 60_000];
        }),
        del: vi.fn(async () => 1),
      }) as unknown as Redis;

    const hits = [0];
    const a = new RedisRateLimitStore('test:', 60_000, fakeClient(hits));
    const b = new RedisRateLimitStore('test:', 60_000, fakeClient(hits));

    const first = await a.increment('127.0.0.1');
    const second = await b.increment('127.0.0.1');

    expect(first.totalHits).toBe(1);
    expect(second.totalHits).toBe(2);
    expect(calls[0][0]).toBe('test:127.0.0.1');
    expect(calls[0][1]).toBe('60000');
  });

  it('throws 503 SERVICE_UNAVAILABLE error when Redis fails (fail-closed)', async () => {
    const failing = {
      eval: vi.fn().mockRejectedValue(new Error('connection is closed')),
      del: vi.fn().mockRejectedValue(new Error('connection is closed')),
    } as unknown as Redis;

    const store = new RedisRateLimitStore('test:', 60_000, failing);
    await expect(store.increment('key')).rejects.toBeInstanceOf(ServiceUnavailableError);
    await expect(store.decrement('key')).rejects.toBeInstanceOf(ServiceUnavailableError);
    await expect(store.resetKey('key')).rejects.toBeInstanceOf(ServiceUnavailableError);
  });
});
