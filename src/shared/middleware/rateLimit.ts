import rateLimit from 'express-rate-limit';
import { config } from '../../config/env';
import { redis } from '../../lib/redis';
import { sendError } from '../utils/response';
import { RedisRateLimitStore } from './redis-rate-limit-store';

const rateLimitStore = (prefix: string) =>
  config.rateLimit.store === 'redis'
    ? { store: new RedisRateLimitStore(prefix, config.rateLimit.windowMs, redis) }
    : {};

const loginLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  limit: () => config.rateLimit.loginMax,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  ...rateLimitStore('rl:login:'),
  handler: (_req, res) => {
    sendError(res, 'Too many requests. Please try again later.', 429, {
      code: 'RATE_LIMITED',
    });
  },
});

const registerLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  limit: () => config.rateLimit.registerMax,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  ...rateLimitStore('rl:register:'),
  handler: (_req, res) => {
    sendError(res, 'Too many registration attempts. Please try again later.', 429, {
      code: 'RATE_LIMITED',
    });
  },
});

const refreshLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  limit: () => config.rateLimit.refreshMax,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  ...rateLimitStore('rl:refresh:'),
  handler: (_req, res) => {
    sendError(res, 'Too many token refresh attempts. Please try again later.', 429, {
      code: 'RATE_LIMITED',
    });
  },
});

/**
 * Moderate limit for authenticated writes. Mounted on the v1 router *after*
 * the auth module so login/register/refresh keep their stricter buckets.
 */
const emailLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  limit: () => config.rateLimit.emailMax,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  ...rateLimitStore('rl:email:'),
  handler: (_req, res) => {
    sendError(res, 'Too many email requests. Please try again later.', 429, {
      code: 'RATE_LIMITED',
    });
  },
});

const writeLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  limit: () => config.rateLimit.writeMax,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  ...rateLimitStore('rl:write:'),
  skip: (req) => !['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method),
  handler: (_req, res) => {
    sendError(res, 'Too many write requests. Please try again later.', 429, {
      code: 'RATE_LIMITED',
    });
  },
});

export const loginRateLimiter = loginLimiter;
export const registerRateLimiter = registerLimiter;
export const refreshRateLimiter = refreshLimiter;
export const writeRateLimiter = writeLimiter;
export const emailRateLimiter = emailLimiter;
