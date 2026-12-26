import { describe, expect, it } from 'vitest';
import { ConfigValidationError, parseConfig } from '../../config/env';

const VALID_PROD_ENV = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://app:dbpass@db.internal:5432/taskflow?sslmode=require',
  JWT_ACCESS_SECRET: 'K7mZp2Qr9Vx4Lt8Nw3Hc6Jb1Sf5Yd0Ga',
  JWT_REFRESH_SECRET: 'R4tYu8Io2Pa6Sd0Fg3Hj7Kl1ZxC5Vb9N',
  RATE_LIMIT_STORE: 'redis',
  WEBHOOK_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  MAIL_PROVIDER: 'resend',
  MAIL_FROM: 'TaskFlow <noreply@taskflow.example>',
  MAIL_API_KEY: 're_123456789',
  METRICS_TOKEN: 'metrics-token-0123456789abcdef',
};

const captureConfigError = (env: Record<string, string | undefined>): ConfigValidationError => {
  let thrown: unknown;
  try {
    parseConfig(env);
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(ConfigValidationError);
  return thrown as ConfigValidationError;
};

describe('environment config validation', () => {
  it('parses a valid production environment and applies defaults', () => {
    const config = parseConfig(VALID_PROD_ENV);

    expect(config.env).toBe('production');
    expect(config.port).toBe(3000);
    expect(config.logLevel).toBe('info');
    expect(config.database.url).toBe(VALID_PROD_ENV.DATABASE_URL);
    expect(config.database.poolMax).toBe(10);
    expect(config.database.statementTimeoutMs).toBe(15000);
    expect(config.database.sslMode).toBeUndefined();
    expect(config.shutdown.timeoutMs).toBe(15000);
    expect(config.rateLimit.store).toBe('redis');
    expect(config.webhooks.encryptionKey).toBe(VALID_PROD_ENV.WEBHOOK_ENCRYPTION_KEY);
    expect(config.redis.url).toBe('redis://localhost:6379');
    expect(config.app.baseUrl).toBe('http://localhost:4000');
    expect(config.mail.provider).toBe('resend');
    expect(config.mail.from).toBe('TaskFlow <noreply@taskflow.example>');
    expect(config.retention.refreshTokenDays).toBe(30);
    expect(config.retention.idempotencyDays).toBe(2);
    expect(config.retention.webhookDeliveryDays).toBe(30);
    expect(config.observability.tracing.enabled).toBe(false);
    expect(config.observability.tracing.endpoint).toBeUndefined();
    expect(config.observability.metrics.enabled).toBe(true);
    expect(config.observability.metrics.token).toBe(VALID_PROD_ENV.METRICS_TOKEN);
    expect(config.observability.errorTracking.dsn).toBeUndefined();
  });

  it('rejects the console mail transport and missing mail settings in production', () => {
    const fieldError = (overrides: Record<string, string | undefined>) =>
      captureConfigError({ ...VALID_PROD_ENV, ...overrides }).fields;

    expect(fieldError({ MAIL_PROVIDER: 'console' })).toContain('MAIL_PROVIDER');
    expect(fieldError({ MAIL_FROM: undefined })).toContain('MAIL_FROM');
    expect(fieldError({ MAIL_API_KEY: undefined })).toContain('MAIL_API_KEY');
    expect(fieldError({ MAIL_API_KEY: '' })).toContain('MAIL_API_KEY');
  });

  it('allows the console transport outside production', () => {
    const config = parseConfig({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://localhost:5432/taskflow',
      MAIL_PROVIDER: 'console',
    });
    expect(config.mail.provider).toBe('console');
    expect(config.app.baseUrl).toBe('http://localhost:4000');
  });

  it('parses explicit pool, timeout, TLS, log and rate-limit overrides', () => {
    const config = parseConfig({
      ...VALID_PROD_ENV,
      PORT: '8080',
      LOG_LEVEL: 'warn',
      DATABASE_POOL_MAX: '25',
      PG_STATEMENT_TIMEOUT_MS: '8000',
      DATABASE_SSL_MODE: 'verify-full',
      SHUTDOWN_TIMEOUT_MS: '9000',
      RATE_LIMIT_LOGIN_MAX: '7',
      TRUST_PROXY: '2',
    });

    expect(config.port).toBe(8080);
    expect(config.logLevel).toBe('warn');
    expect(config.database.poolMax).toBe(25);
    expect(config.database.statementTimeoutMs).toBe(8000);
    expect(config.database.sslMode).toBe('verify-full');
    expect(config.shutdown.timeoutMs).toBe(9000);
    expect(config.rateLimit.loginMax).toBe(7);
    expect(config.security.trustProxy).toBe(2);
  });

  it('accepts placeholders and missing secrets outside production', () => {
    const config = parseConfig({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:55432/taskflow',
      JWT_ACCESS_SECRET: 'replace-me',
      JWT_REFRESH_SECRET: 'replace-me',
    });

    expect(config.env).toBe('development');
    expect(config.logLevel).toBe('debug');
    expect(config.rateLimit.store).toBe('memory');
    expect(config.jwt.accessSecret).toBe('replace-me');
    expect(config.webhooks.encryptionKey).toBeUndefined();
  });

  it('requires DATABASE_URL and reports only the field name, never secret values', () => {
    const { DATABASE_URL: _missing, ...withoutDatabase } = VALID_PROD_ENV;
    const error = captureConfigError(withoutDatabase);

    expect(error.fields).toContain('DATABASE_URL');
    expect(error.message).toContain('DATABASE_URL');
    expect(error.message).not.toContain(VALID_PROD_ENV.JWT_ACCESS_SECRET);
    expect(error.message).not.toContain(VALID_PROD_ENV.JWT_REFRESH_SECRET);
    expect(error.message).not.toContain(VALID_PROD_ENV.WEBHOOK_ENCRYPTION_KEY);
    expect(error.message).not.toContain('dbpass');
  });

  it.each([
    ['missing', undefined, 'JWT_ACCESS_SECRET'],
    ['short', 'too-short', 'JWT_ACCESS_SECRET'],
    ['placeholder', 'replace-me'.repeat(4), 'JWT_ACCESS_SECRET'],
  ] as const)('rejects a %s access secret in production', (_label, value, field) => {
    const error = captureConfigError({ ...VALID_PROD_ENV, JWT_ACCESS_SECRET: value });
    expect(error.fields).toContain(field);
  });

  it('rejects a missing, short or placeholder refresh secret in production', () => {
    expect(captureConfigError({ ...VALID_PROD_ENV, JWT_REFRESH_SECRET: undefined }).fields).toContain(
      'JWT_REFRESH_SECRET',
    );
    expect(captureConfigError({ ...VALID_PROD_ENV, JWT_REFRESH_SECRET: 'short' }).fields).toContain(
      'JWT_REFRESH_SECRET',
    );
    expect(
      captureConfigError({
        ...VALID_PROD_ENV,
        JWT_REFRESH_SECRET: 'change-me-change-me-change-me-1234',
      }).fields,
    ).toContain('JWT_REFRESH_SECRET');
  });

  it('rejects identical JWT secrets in production', () => {
    const error = captureConfigError({
      ...VALID_PROD_ENV,
      JWT_REFRESH_SECRET: VALID_PROD_ENV.JWT_ACCESS_SECRET,
    });
    expect(error.fields).toContain('JWT_REFRESH_SECRET');
  });

  it('requires RATE_LIMIT_STORE=redis in production', () => {
    expect(captureConfigError({ ...VALID_PROD_ENV, RATE_LIMIT_STORE: 'memory' }).fields).toContain(
      'RATE_LIMIT_STORE',
    );

    const { RATE_LIMIT_STORE: _store, ...withoutStore } = VALID_PROD_ENV;
    expect(captureConfigError(withoutStore).fields).toContain('RATE_LIMIT_STORE');
  });

  it('requires a valid 32-byte base64 webhook encryption key in production', () => {
    expect(
      captureConfigError({ ...VALID_PROD_ENV, WEBHOOK_ENCRYPTION_KEY: undefined }).fields,
    ).toContain('WEBHOOK_ENCRYPTION_KEY');
    expect(
      captureConfigError({ ...VALID_PROD_ENV, WEBHOOK_ENCRYPTION_KEY: 'not-a-key' }).fields,
    ).toContain('WEBHOOK_ENCRYPTION_KEY');
    expect(
      captureConfigError({
        ...VALID_PROD_ENV,
        WEBHOOK_ENCRYPTION_KEY: Buffer.alloc(16, 1).toString('base64'),
      }).fields,
    ).toContain('WEBHOOK_ENCRYPTION_KEY');
  });

  it('rejects malformed URLs, ports, durations and booleans in any environment', () => {
    const error = captureConfigError({
      NODE_ENV: 'development',
      DATABASE_URL: 'not-a-url',
      REDIS_URL: 'http://localhost:6379',
      CORS_ORIGIN: 'not-a-url',
      PORT: 'not-a-port',
      JWT_ACCESS_EXPIRY: '15',
      REDIS_ENABLED: 'sometimes',
    });

    expect(error.fields).toEqual(
      expect.arrayContaining([
        'DATABASE_URL',
        'REDIS_URL',
        'CORS_ORIGIN',
        'PORT',
        'JWT_ACCESS_EXPIRY',
        'REDIS_ENABLED',
      ]),
    );
  });

  it('rejects out-of-range numeric settings', () => {
    const error = captureConfigError({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://localhost:5432/taskflow',
      PORT: '70000',
      DATABASE_POOL_MAX: '0',
      PG_STATEMENT_TIMEOUT_MS: '0',
      SHUTDOWN_TIMEOUT_MS: '0',
      RATE_LIMIT_LOGIN_MAX: '0',
    });

    expect(error.fields).toEqual(
      expect.arrayContaining([
        'PORT',
        'DATABASE_POOL_MAX',
        'PG_STATEMENT_TIMEOUT_MS',
        'SHUTDOWN_TIMEOUT_MS',
        'RATE_LIMIT_LOGIN_MAX',
      ]),
    );
  });

  it('validates observability settings and requires protected metrics in production', () => {
    expect(
      captureConfigError({ ...VALID_PROD_ENV, METRICS_TOKEN: undefined }).fields,
    ).toContain('METRICS_TOKEN');
    expect(
      captureConfigError({ ...VALID_PROD_ENV, METRICS_TOKEN: 'too-short' }).fields,
    ).toContain('METRICS_TOKEN');
    expect(
      captureConfigError({ ...VALID_PROD_ENV, METRICS_TOKEN: 'change-me-change-me' }).fields,
    ).toContain('METRICS_TOKEN');
    expect(
      captureConfigError({
        ...VALID_PROD_ENV,
        OTEL_ENABLED: 'true',
        OTEL_EXPORTER_OTLP_ENDPOINT: undefined,
      }).fields,
    ).toContain('OTEL_EXPORTER_OTLP_ENDPOINT');
    expect(
      captureConfigError({
        ...VALID_PROD_ENV,
        OTEL_ENABLED: 'true',
        OTEL_EXPORTER_OTLP_ENDPOINT: 'ftp://collector:4318',
        SENTRY_DSN: 'not-a-url',
      }).fields,
    ).toEqual(
      expect.arrayContaining(['OTEL_EXPORTER_OTLP_ENDPOINT', 'SENTRY_DSN']),
    );

    const config = parseConfig({
      ...VALID_PROD_ENV,
      METRICS_ENABLED: 'false',
      OTEL_ENABLED: 'true',
      OTEL_SERVICE_NAME: 'taskflow-staging-api',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://otel-collector:4318',
      SENTRY_DSN: 'https://key@o0.ingest.sentry.io/1',
    });
    expect(config.observability.metrics.enabled).toBe(false);
    expect(config.observability.tracing).toMatchObject({
      enabled: true,
      serviceName: 'taskflow-staging-api',
      endpoint: 'http://otel-collector:4318',
    });
    expect(config.observability.errorTracking.dsn).toBe(
      'https://key@o0.ingest.sentry.io/1',
    );
  });
});
