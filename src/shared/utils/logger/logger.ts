import winston from 'winston';
import { config } from '../../../config/env';
import { getContext } from '../../observability/context';
import {
  REDACTED,
  isSensitiveKey,
  redactSensitiveValue,
} from '../../observability/redaction';

const redactionFormat = winston.format((info) => {
  for (const key of Object.keys(info)) {
    info[key] = isSensitiveKey(key) ? REDACTED : redactSensitiveValue(info[key]);
  }
  return info;
})();

/**
 * Recursively removes secrets from every log record, including nested metadata
 * objects and arrays. Keys are matched case-insensitively.
 */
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
  if (context.traceId !== undefined) metadata.traceId = context.traceId;
  if (context.spanId !== undefined) metadata.spanId = context.spanId;
  return metadata;
};

export const getLogMetadata = (meta?: unknown): Record<string, unknown> => {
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
    baseLogger.log(level, message, getLogMetadata(meta));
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
