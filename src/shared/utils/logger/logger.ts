import winston from 'winston';
import { config } from '../../../config/env';
import { getContext } from '../../observability/context';

const SENSITIVE_KEYS = new Set([
  'password',
  'token',
  'authorization',
  'tokenhash',
  'refreshtoken',
  'accesstoken',
]);

const REDACTED = '[REDACTED]';

const redactValue = (value: unknown, seen: WeakSet<object>): unknown => {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date || Buffer.isBuffer(value) || value instanceof Error) return value;
  if (seen.has(value)) return '[Circular]';

  seen.add(value);

  const result = Array.isArray(value)
    ? value.map((item) => redactValue(item, seen))
    : Object.fromEntries(
        Object.entries(value).map(([key, nested]) => [
          key,
          SENSITIVE_KEYS.has(key.toLowerCase()) ? REDACTED : redactValue(nested, seen),
        ]),
      );

  seen.delete(value);
  return result;
};

/**
 * Recursively removes secrets from every log record, including nested metadata
 * objects and arrays. Keys are matched case-insensitively.
 */
const redactionFormat = winston.format((info) => {
  for (const key of Object.keys(info)) {
    info[key] = SENSITIVE_KEYS.has(key.toLowerCase())
      ? REDACTED
      : redactValue(info[key], new WeakSet());
  }
  return info;
})();

const jsonFormat = winston.format.combine(
  winston.format.timestamp(),
  winston.format.errors({ stack: true }),
  redactionFormat,
  winston.format.json(),
);

const consoleFormat =
  config.env === 'production'
    ? jsonFormat
    : winston.format.combine(
        redactionFormat,
        winston.format.colorize(),
        winston.format.simple(),
        winston.format.printf(({ level, message, ...meta }) => {
          return `${level}: ${message} ${
            Object.keys(meta).length ? JSON.stringify(meta, null, 2) : ''
          }`;
        }),
      );

const baseLogger = winston.createLogger({
  level: config.logLevel,
  format: jsonFormat,
  transports: [new winston.transports.Console({ format: consoleFormat })],
});

const contextMetadata = (): Record<string, unknown> => {
  const context = getContext();
  if (!context) return {};

  const metadata: Record<string, unknown> = { requestId: context.requestId };
  if (context.userId !== undefined) metadata.userId = context.userId;
  if (context.organizationId !== undefined) metadata.organizationId = context.organizationId;
  if (context.jobId !== undefined) metadata.jobId = context.jobId;
  if (context.attempt !== undefined) metadata.attempt = context.attempt;
  return metadata;
};

const metadataFrom = (meta?: unknown): Record<string, unknown> => {
  const context = contextMetadata();
  if (meta === undefined) return context;

  if (meta instanceof Error) {
    return {
      ...context,
      error: { name: meta.name, message: meta.message, stack: meta.stack },
    };
  }

  if (typeof meta === 'object' && meta !== null) {
    return { ...context, ...(meta as Record<string, unknown>) };
  }

  return { ...context, meta };
};

const logAt = (level: string) => {
  return (message: string, meta?: unknown): winston.Logger =>
    baseLogger.log(level, message, metadataFrom(meta));
};

/**
 * Context-aware logger. Existing call sites keep using logger.info/warn/error/
 * debug; request and job identifiers are merged in automatically.
 */
export const logger = {
  info: logAt('info'),
  warn: logAt('warn'),
  error: logAt('error'),
  debug: logAt('debug'),
};
