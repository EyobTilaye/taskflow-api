import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { config } from '../../config/env';
import { logger } from '../utils/logger/logger';
import { ApiErrorCode } from '../types/errors';
import { sendError } from '../utils/response';
import { captureException } from '../observability/error-tracking';

const API_ERROR_CODES: readonly ApiErrorCode[] = [
  'VALIDATION_ERROR',
  'STALE_VERSION',
  'TENANT_FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'SERVICE_UNAVAILABLE',
  'INTERNAL',
  'UNAUTHORIZED',
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isApiErrorCode = (value: unknown): value is ApiErrorCode =>
  typeof value === 'string' && (API_ERROR_CODES as readonly string[]).includes(value);

export const errorHandler = (
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
) => {
  const record = isRecord(err) ? err : {};
  const message =
    err instanceof Error
      ? err.message
      : typeof record.message === 'string'
        ? record.message
        : 'Internal server error';
  const stack =
    err instanceof Error
      ? err.stack
      : typeof record.stack === 'string'
        ? record.stack
        : undefined;
  const statusCode = typeof record.statusCode === 'number' ? record.statusCode : undefined;
  const code = isApiErrorCode(record.code) ? record.code : undefined;
  const errors = Array.isArray(record.errors) ? record.errors : [];
  const details = isRecord(record.details) ? record.details : undefined;

  logger.error(message, {
    stack,
    path: req.path,
    method: req.method,
    ip: req.ip,
    requestId: req.requestId,
  });

  // Our custom errors
  if (statusCode) {
    return sendError(res, message, statusCode, {
      code,
      errors,
      details,
    });
  }

  // Prisma errors
  if (record.code === 'P2002') {
    return sendError(res, 'A record with this value already exists', 409, {
      code: 'CONFLICT',
    });
  }
  if (record.code === 'P2025') {
    return sendError(res, 'Record not found', 404, { code: 'NOT_FOUND' });
  }

  // Zod errors
  if (err instanceof ZodError) {
    const formattedErrors = err.issues.map((e) => ({
      field: e.path.join('.'),
      message: e.message,
      code: e.code,
    }));
    return sendError(res, 'Validation error', 400, {
      code: 'VALIDATION_ERROR',
      errors: formattedErrors,
    });
  }

  // Default
  const errorStatus = 500;
  const errorMessage = config.env === 'production'
    ? 'Internal server error'
    : message;

  captureException(err, { path: req.path, method: req.method });
  return sendError(res, errorMessage, errorStatus, { code: 'INTERNAL' });
};
