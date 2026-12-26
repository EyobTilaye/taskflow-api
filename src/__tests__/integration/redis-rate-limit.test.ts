import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import rateLimit from 'express-rate-limit';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';

process.env.RATE_LIMIT_STORE = 'redis';
process.env.REDIS_ENABLED = 'true';
process.env.RATE_LIMIT_LOGIN_MAX = '2';
process.env.RATE_LIMIT_WINDOW_MS = '60000';

let app: (typeof import('../../app.js'))['app'];
let store: (typeof import('../../config/env.js'))['config']['rateLimit']['store'];
let connectRedis: (typeof import('../../lib/redis.js'))['connectRedis'];
let redisClient: (typeof import('../../lib/redis.js'))['redis'];
let closeRedis: (typeof import('../../lib/redis.js'))['closeRedis'];

const randomIp = () =>
  `198.51.100.${Math.floor(Math.random() * 200) + 1}`;

describe('Redis-backed distributed rate limiting', () => {
  beforeAll(async () => {
    const redisModule = await import('../../lib/redis.js');
    redisClient = redisModule.redis;
    connectRedis = redisModule.connectRedis;
    closeRedis = redisModule.closeRedis;
    await connectRedis();
    const envModule = await import('../../config/env.js');
    store = envModule.config.rateLimit.store;
    ({ app } = await import('../../app.js'));
  });

  afterAll(async () => {
    await closeRedis();
  });

  it('uses the redis store when RATE_LIMIT_STORE=redis', () => {
    expect(store).toBe('redis');
  });

  it('applies a shared limit on the auth route and returns 429', async () => {
    const ip = randomIp();
    const attempt = () =>
      request(app)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', ip)
        .send({ email: `${randomUUID()}@itest.local`, password: 'WrongPassword1' });

    expect((await attempt()).status).toBe(401);
    expect((await attempt()).status).toBe(401);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMITED');
  });

  it('shares limits across two independent app instances', async () => {
    const prefix = `rl:test:${randomUUID()}:`;
    const url = process.env.REDIS_URL ?? 'redis://localhost:6379';
    const clientA = new Redis(url, { lazyConnect: true, enableOfflineQueue: false });
    const clientB = new Redis(url, { lazyConnect: true, enableOfflineQueue: false });
    await Promise.all([clientA.connect(), clientB.connect()]);

    const { RedisRateLimitStore } = await import(
      '../../shared/middleware/redis-rate-limit-store.js'
    );
    const makeApp = (client: Redis) => {
      const instance = express();
      instance.get(
        '/limit',
        rateLimit({
          windowMs: 60_000,
          limit: 2,
          standardHeaders: 'draft-8',
          legacyHeaders: false,
          store: new RedisRateLimitStore(prefix, 60_000, client),
        }),
        (_req, res) => {
          res.json({ ok: true });
        },
      );
      return instance;
    };

    const appA = makeApp(clientA);
    const appB = makeApp(clientB);
    try {
      expect((await request(appA).get('/limit')).status).toBe(200);
      expect((await request(appB).get('/limit')).status).toBe(200);
      expect((await request(appA).get('/limit')).status).toBe(429);
    } finally {
      // cleanup test keys and clients
      const keys = await redisClient.keys(`${prefix}*`);
      if (keys.length > 0) await redisClient.del(...keys);
      clientA.disconnect();
      clientB.disconnect();
    }
  });

  it('fails closed with 503 when Redis is unavailable on auth routes', async () => {
    redisClient.disconnect();
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', randomIp())
      .send({ email: `${randomUUID()}@itest.local`, password: 'WrongPassword1' });

    expect(res.status).toBe(503);
    expect(res.body.code).toBe('SERVICE_UNAVAILABLE');
  });
});
