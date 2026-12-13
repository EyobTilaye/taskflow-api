import dotenv from 'dotenv';

dotenv.config();

const nodeEnv = process.env.NODE_ENV || 'development';

/**
 * Parse a JWT-style duration (`15m`, `12h`, `7d`) into milliseconds. Used for
 * cookie max-age; the JWT library owns the authoritative expiry.
 */
const parseDurationMs = (value: string, fallbackMs: number): number => {
  const match = /^(\d+)([smhd])$/.exec(value.trim());
  if (!match) return fallbackMs;

  const amount = Number(match[1]);
  const unitMs: Record<string, number> = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return amount * unitMs[match[2]];
};

const intFromEnv = (name: string, fallback: number): number => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/**
 * Express treats a string `trust proxy` value as a CIDR/IP list, so a numeric
 * value must become a number to mean "number of proxy hops". Anything else
 * (for example `loopback, 10.0.0.0/8`) is passed through as a list.
 */
const trustProxyFromEnv = (raw: string | undefined, fallback: number): number | string => {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = raw.trim();
  return /^\d+$/.test(value) ? Number(value) : value;
};

/**
 * Rate limits are relaxed under `NODE_ENV=test` so integration suites that
 * create many accounts do not trip production-style limits. An explicit env
 * var always wins, which lets the rate-limit suite set a tiny limit before
 * importing the app.
 */
const rateLimitMax = (name: string, production: number): number => {
  const fallback = nodeEnv === 'test' ? 10_000 : production;
  return intFromEnv(name, fallback);
};

const refreshExpiry = process.env.JWT_REFRESH_EXPIRY || '7d';

export const config = {
  env: nodeEnv,
  port: parseInt(process.env.PORT || '3000', 10),
  apiVersion: process.env.API_VERSION || 'v1',
  logLevel: process.env.LOG_LEVEL || (nodeEnv === 'production' ? 'info' : 'debug'),

  database: {
    url: process.env.DATABASE_URL!,
  },
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET!,
    refreshSecret: process.env.JWT_REFRESH_SECRET!,
    accessExpiry: process.env.JWT_ACCESS_EXPIRY || '15m',
    refreshExpiry,
    refreshExpiryMs: parseDurationMs(refreshExpiry, 7 * 24 * 60 * 60 * 1000),
  },

  security: {
    bcryptRounds: parseInt(process.env.BCRYPT_SALT_ROUNDS || '12', 10),
    corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:3000',
    trustProxy: trustProxyFromEnv(process.env.TRUST_PROXY, 1),
  },
  auth: {
    // Enforced in auth.service#validateCredentials. Default off because this
    // project has no email delivery yet; enable only once a verification-link
    // flow exists, otherwise new accounts cannot sign in to verify themselves.
    requireEmailVerification: process.env.REQUIRE_EMAIL_VERIFICATION === 'true',
  },
  rateLimit: {
    windowMs: intFromEnv('RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
    // Getters: the limiter uses these per request, so a test can lower a limit
    // without re-importing the app module graph.
    get loginMax() {
      return rateLimitMax('RATE_LIMIT_LOGIN_MAX', 5);
    },
    get registerMax() {
      return rateLimitMax('RATE_LIMIT_REGISTER_MAX', 3);
    },
    get refreshMax() {
      return rateLimitMax('RATE_LIMIT_REFRESH_MAX', 30);
    },
    get writeMax() {
      return rateLimitMax('RATE_LIMIT_WRITE_MAX', 120);
    },
  },
  idempotency: {
    ttlMs: intFromEnv('IDEMPOTENCY_TTL_MS', 24 * 60 * 60 * 1000),
    maxKeyLength: intFromEnv('IDEMPOTENCY_MAX_KEY_LENGTH', 255),
  },
  redis: {
    enabled: process.env.REDIS_ENABLED !== 'false',
    url: process.env.REDIS_URL || 'redis://localhost:6379',
    membershipTtlSeconds: intFromEnv('REDIS_MEMBERSHIP_TTL_SECONDS', 60),
    projectMetricsTtlSeconds: intFromEnv('REDIS_PROJECT_METRICS_TTL_SECONDS', 300),
  },
  queue: {
    enabled: process.env.QUEUE_ENABLED !== 'false',
    concurrency: intFromEnv('WORKER_CONCURRENCY', 5),
  },
  webhooks: {
    timeoutMs: intFromEnv('WEBHOOK_TIMEOUT_MS', 5000),
    maxAttempts: intFromEnv('WEBHOOK_MAX_ATTEMPTS', 5),
  },
} as const;
