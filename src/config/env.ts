import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

export type EnvSource = Record<string, string | undefined>;

const DURATION_PATTERN = /^\d+[smhd]$/;
const MAX_INT = 2_147_483_647;

const intString = (fallback: number, min: number, max: number) =>
  z.preprocess(
    (value) => (value === undefined || value === '' ? String(fallback) : value),
    z
      .string()
      .trim()
      .regex(/^\d+$/, 'must be a non-negative integer')
      .transform(Number)
      .pipe(z.number().int().min(min).max(max)),
  );

const optionalIntString = (min: number, max: number) =>
  z.preprocess(
    (value) => (value === undefined || value === '' ? undefined : value),
    z
      .string()
      .trim()
      .regex(/^\d+$/, 'must be a non-negative integer')
      .transform(Number)
      .pipe(z.number().int().min(min).max(max))
      .optional(),
  );

const booleanString = (fallback: boolean) =>
  z.preprocess(
    (value) => (value === undefined || value === '' ? String(fallback) : value),
    z.enum(['true', 'false']).transform((value) => value === 'true'),
  );

const optionalString = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().optional(),
);

const isUrlWithProtocols = (value: string, protocols: readonly string[]): boolean => {
  try {
    const parsed = new URL(value);
    return protocols.includes(parsed.protocol.replace(/:$/, ''));
  } catch {
    return false;
  }
};

const urlString = (protocols: readonly string[], fallback?: string) => {
  const schema = z
    .string()
    .url()
    .refine(
      (value) => isUrlWithProtocols(value, protocols),
      `must use ${protocols.join(' or ')}`,
    );
  if (fallback === undefined) return schema;
  return z.preprocess((value) => (value === undefined || value === '' ? fallback : value), schema);
};

const optionalUrlString = (protocols: readonly string[]) =>
  z.preprocess(
    (value) => (value === undefined || value === '' ? undefined : value),
    z
      .string()
      .url()
      .refine(
        (value) => isUrlWithProtocols(value, protocols),
        `must use ${protocols.join(' or ')}`,
      )
      .optional(),
  );

const durationString = (fallback: string) =>
  z.preprocess(
    (value) => (value === undefined || value === '' ? fallback : value),
    z.string().trim().regex(DURATION_PATTERN, 'must be a duration like 15m or 7d'),
  );

const optionalEnum = <const T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(
    (value) => (value === undefined || value === '' ? undefined : value),
    z.enum(values).optional(),
  );

const PLACEHOLDER_PATTERNS = [
  /replace[-_ ]?me/i,
  /change[-_ ]?me/i,
  /changeme/i,
  /placeholder/i,
  /example/i,
  /your[-_ ]?(secret|key)/i,
  /^(secret|password|test|development|dev|todo)$/i,
];

const isPlaceholderSecret = (value: string): boolean =>
  PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(value.trim()));

const isWebhookEncryptionKey = (value: string): boolean => {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  const decoded = Buffer.from(value, 'base64');
  return decoded.length === 32 && decoded.toString('base64') === value;
};

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: intString(3000, 1, 65535),
    APP_BASE_URL: urlString(['http', 'https'], 'http://localhost:4000'),
    API_VERSION: z.preprocess(
      (value) => (value === undefined || value === '' ? 'v1' : value),
      z.string().regex(/^v\d+$/, 'must look like v1'),
    ),
    LOG_LEVEL: optionalEnum(['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly']),

    DATABASE_URL: urlString(['postgres', 'postgresql']),
    DATABASE_POOL_MAX: intString(10, 1, 1000),
    PG_STATEMENT_TIMEOUT_MS: intString(15000, 1, MAX_INT),
    DATABASE_SSL_MODE: optionalEnum(['disable', 'require', 'verify-full']),

    SHUTDOWN_TIMEOUT_MS: intString(15000, 1, MAX_INT),

    TRUST_PROXY: z.string().optional(),
    CORS_ORIGIN: z.preprocess(
      (value) => (value === undefined || value === '' ? 'http://localhost:3000' : value),
      z
        .string()
        .refine(
          (value) => value === '*' || isUrlWithProtocols(value, ['http', 'https']),
          'must be an http(s) URL or *',
        ),
    ),

    JWT_ACCESS_SECRET: optionalString,
    JWT_REFRESH_SECRET: optionalString,
    JWT_ACCESS_EXPIRY: durationString('15m'),
    JWT_REFRESH_EXPIRY: durationString('7d'),
    BCRYPT_SALT_ROUNDS: intString(12, 4, 31),
    REQUIRE_EMAIL_VERIFICATION: booleanString(false),

    RATE_LIMIT_STORE: z.enum(['memory', 'redis']).default('memory'),
    RATE_LIMIT_WINDOW_MS: intString(15 * 60 * 1000, 1, MAX_INT),
    RATE_LIMIT_LOGIN_MAX: optionalIntString(1, MAX_INT),
    RATE_LIMIT_REGISTER_MAX: optionalIntString(1, MAX_INT),
    RATE_LIMIT_REFRESH_MAX: optionalIntString(1, MAX_INT),
    RATE_LIMIT_WRITE_MAX: optionalIntString(1, MAX_INT),
    RATE_LIMIT_EMAIL_MAX: optionalIntString(1, MAX_INT),

    IDEMPOTENCY_TTL_MS: intString(24 * 60 * 60 * 1000, 1, MAX_INT),
    IDEMPOTENCY_MAX_KEY_LENGTH: intString(255, 1, MAX_INT),

    REDIS_ENABLED: booleanString(true),
    REDIS_URL: urlString(['redis', 'rediss'], 'redis://localhost:6379'),
    REDIS_MEMBERSHIP_TTL_SECONDS: intString(60, 1, MAX_INT),
    REDIS_PROJECT_METRICS_TTL_SECONDS: intString(300, 1, MAX_INT),

    QUEUE_ENABLED: booleanString(true),
    WORKER_CONCURRENCY: intString(5, 1, MAX_INT),

    WEBHOOK_TIMEOUT_MS: intString(5000, 1, MAX_INT),
    WEBHOOK_MAX_ATTEMPTS: intString(5, 1, MAX_INT),
    WEBHOOK_ENCRYPTION_KEY: optionalString,

    MAIL_PROVIDER: z.enum(['console', 'resend', 'ses']).default('console'),
    MAIL_FROM: optionalString,
    MAIL_API_KEY: optionalString,

    REFRESH_TOKEN_RETENTION_DAYS: intString(30, 0, 3650),
    IDEMPOTENCY_RETENTION_DAYS: intString(2, 0, 3650),
    WEBHOOK_DELIVERY_RETENTION_DAYS: intString(30, 0, 3650),

    OTEL_ENABLED: booleanString(false),
    OTEL_SERVICE_NAME: optionalString,
    OTEL_EXPORTER_OTLP_ENDPOINT: optionalUrlString(['http', 'https']),
    METRICS_ENABLED: booleanString(true),
    METRICS_TOKEN: optionalString,
    WORKER_METRICS_PORT: intString(9464, 1, 65535),
    SENTRY_DSN: optionalUrlString(['http', 'https']),
  })
  .superRefine((env, ctx) => {
    const addIssue = (field: string, message: string) => {
      ctx.addIssue({ code: 'custom', path: [field], message });
    };

    if (
      env.WEBHOOK_ENCRYPTION_KEY !== undefined &&
      !isWebhookEncryptionKey(env.WEBHOOK_ENCRYPTION_KEY)
    ) {
      addIssue('WEBHOOK_ENCRYPTION_KEY', 'must be a base64-encoded 32-byte key');
    }

    if (env.METRICS_TOKEN !== undefined && env.METRICS_TOKEN.length < 16) {
      addIssue('METRICS_TOKEN', 'must be at least 16 characters');
    }

    if (env.OTEL_ENABLED && env.OTEL_EXPORTER_OTLP_ENDPOINT === undefined) {
      addIssue('OTEL_EXPORTER_OTLP_ENDPOINT', 'is required when OTEL_ENABLED=true');
    }

    if (env.NODE_ENV !== 'production') return;

    for (const field of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
      const value = env[field];
      if (value === undefined) {
        addIssue(field, 'is required in production');
      } else if (value.length < 32) {
        addIssue(field, 'must be at least 32 characters in production');
      } else if (isPlaceholderSecret(value)) {
        addIssue(field, 'must not be a placeholder in production');
      }
    }

    if (
      env.JWT_ACCESS_SECRET !== undefined &&
      env.JWT_REFRESH_SECRET !== undefined &&
      env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET
    ) {
      addIssue('JWT_REFRESH_SECRET', 'must differ from JWT_ACCESS_SECRET in production');
    }

    if (env.RATE_LIMIT_STORE !== 'redis') {
      addIssue('RATE_LIMIT_STORE', 'must be redis in production');
    }

    if (env.WEBHOOK_ENCRYPTION_KEY === undefined) {
      addIssue('WEBHOOK_ENCRYPTION_KEY', 'is required in production');
    }

    if (env.MAIL_PROVIDER === 'console') {
      addIssue('MAIL_PROVIDER', 'must not be console in production');
    }
    if (env.MAIL_FROM === undefined) {
      addIssue('MAIL_FROM', 'is required in production');
    }
    if (env.MAIL_API_KEY === undefined) {
      addIssue('MAIL_API_KEY', 'is required in production');
    }
    if (env.METRICS_ENABLED && env.METRICS_TOKEN === undefined) {
      addIssue('METRICS_TOKEN', 'is required in production when METRICS_ENABLED=true');
    } else if (env.METRICS_TOKEN !== undefined && isPlaceholderSecret(env.METRICS_TOKEN)) {
      addIssue('METRICS_TOKEN', 'must not be a placeholder in production');
    }
  });

export class ConfigValidationError extends Error {
  public readonly fields: readonly string[];

  constructor(fields: readonly string[]) {
    // Field names only: never echo env values, secrets included.
    super(`Invalid environment configuration: ${fields.join(', ')}`);
    this.name = 'ConfigValidationError';
    this.fields = fields;
  }
}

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
 * importing the app. Getters keep reading `rawEnv` at request time so those
 * test overrides take effect after module import.
 */
const rateLimitMax = (
  env: EnvSource,
  nodeEnv: string,
  name: string,
  production: number,
): number => {
  const fallback = nodeEnv === 'test' ? 10_000 : production;
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export const parseConfig = (rawEnv: EnvSource = process.env) => {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const fields = [
      ...new Set(parsed.error.issues.map((issue) => String(issue.path[0] ?? 'env'))),
    ];
    throw new ConfigValidationError(fields);
  }

  const env = parsed.data;
  const nodeEnv = env.NODE_ENV;
  const refreshExpiry = env.JWT_REFRESH_EXPIRY;

  return {
    env: nodeEnv,
    port: env.PORT,
    apiVersion: env.API_VERSION,
    logLevel: env.LOG_LEVEL ?? (nodeEnv === 'production' ? 'info' : 'debug'),

    app: {
      baseUrl: env.APP_BASE_URL,
    },

    shutdown: {
      timeoutMs: env.SHUTDOWN_TIMEOUT_MS,
    },

    database: {
      url: env.DATABASE_URL,
      poolMax: env.DATABASE_POOL_MAX,
      statementTimeoutMs: env.PG_STATEMENT_TIMEOUT_MS,
      sslMode: env.DATABASE_SSL_MODE,
    },
    jwt: {
      accessSecret: env.JWT_ACCESS_SECRET ?? '',
      refreshSecret: env.JWT_REFRESH_SECRET ?? '',
      accessExpiry: env.JWT_ACCESS_EXPIRY,
      refreshExpiry,
      refreshExpiryMs: parseDurationMs(refreshExpiry, 7 * 24 * 60 * 60 * 1000),
    },

    security: {
      bcryptRounds: env.BCRYPT_SALT_ROUNDS,
      corsOrigin: env.CORS_ORIGIN,
      trustProxy: trustProxyFromEnv(env.TRUST_PROXY, 1),
    },
    auth: {
      // Enforced in auth.service#validateCredentials. Default off because this
      // project has no email delivery yet; enable only once a verification-link
      // flow exists, otherwise new accounts cannot sign in to verify themselves.
      requireEmailVerification: env.REQUIRE_EMAIL_VERIFICATION,
    },
    rateLimit: {
      windowMs: env.RATE_LIMIT_WINDOW_MS,
      store: env.RATE_LIMIT_STORE,
      // Getters: the limiter uses these per request, so a test can lower a limit
      // without re-importing the app module graph.
      get loginMax() {
        return rateLimitMax(rawEnv, nodeEnv, 'RATE_LIMIT_LOGIN_MAX', 5);
      },
      get registerMax() {
        return rateLimitMax(rawEnv, nodeEnv, 'RATE_LIMIT_REGISTER_MAX', 3);
      },
      get refreshMax() {
        return rateLimitMax(rawEnv, nodeEnv, 'RATE_LIMIT_REFRESH_MAX', 30);
      },
      get writeMax() {
        return rateLimitMax(rawEnv, nodeEnv, 'RATE_LIMIT_WRITE_MAX', 120);
      },
      get emailMax() {
        return rateLimitMax(rawEnv, nodeEnv, 'RATE_LIMIT_EMAIL_MAX', 5);
      },
    },
    idempotency: {
      ttlMs: env.IDEMPOTENCY_TTL_MS,
      maxKeyLength: env.IDEMPOTENCY_MAX_KEY_LENGTH,
    },
    redis: {
      enabled: env.REDIS_ENABLED,
      url: env.REDIS_URL,
      membershipTtlSeconds: env.REDIS_MEMBERSHIP_TTL_SECONDS,
      projectMetricsTtlSeconds: env.REDIS_PROJECT_METRICS_TTL_SECONDS,
    },
    queue: {
      enabled: env.QUEUE_ENABLED,
      concurrency: env.WORKER_CONCURRENCY,
    },
    webhooks: {
      timeoutMs: env.WEBHOOK_TIMEOUT_MS,
      maxAttempts: env.WEBHOOK_MAX_ATTEMPTS,
      encryptionKey: env.WEBHOOK_ENCRYPTION_KEY,
    },
    mail: {
      provider: env.MAIL_PROVIDER,
      from: env.MAIL_FROM,
      apiKey: env.MAIL_API_KEY,
    },
    retention: {
      refreshTokenDays: env.REFRESH_TOKEN_RETENTION_DAYS,
      idempotencyDays: env.IDEMPOTENCY_RETENTION_DAYS,
      webhookDeliveryDays: env.WEBHOOK_DELIVERY_RETENTION_DAYS,
    },
    observability: {
      tracing: {
        enabled: env.OTEL_ENABLED,
        serviceName: env.OTEL_SERVICE_NAME,
        endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
      },
      metrics: {
        enabled: env.METRICS_ENABLED,
        token: env.METRICS_TOKEN,
        workerPort: env.WORKER_METRICS_PORT,
      },
      errorTracking: {
        dsn: env.SENTRY_DSN,
      },
    },
  } as const;
};

export const config = parseConfig(process.env);
