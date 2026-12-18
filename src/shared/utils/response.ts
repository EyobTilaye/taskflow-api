import { Response } from 'express';
import { ApiErrorCode, errorCodeForStatus } from '../types/errors';

export const sendSuccess = <T>(
  res: Response,
  data: T,
  message?: string,
  statusCode = 200
) => {
  return res.status(statusCode).json({
    success: true,
    message: message || 'Operation successful',
    data,
    timestamp: new Date().toISOString(),
  });
};

/**
 * Creates set `Location` to the canonical item URL (P2-5) while keeping the
 * normal success envelope.
 */
export const sendCreated = <T>(
  res: Response,
  data: T,
  location: string,
  message = 'Created successfully',
) => {
  res.setHeader('Location', location);
  return sendSuccess(res, data, message, 201);
};

/**
 * Deletes return an empty 204 body instead of `{ data: null }` (P2-4).
 */
export const sendNoContent = (res: Response) => {
  return res.status(204).send();
};

export interface SendErrorOptions {
  code?: ApiErrorCode;
  errors?: unknown[];
  details?: Record<string, unknown>;
}

export const sendError = (
  res: Response,
  message: string,
  statusCode = 400,
  options: SendErrorOptions = {},
) => {
  const body: Record<string, unknown> = {
    success: false,
    code: options.code ?? errorCodeForStatus(statusCode),
    message,
    errors: options.errors ?? [],
    timestamp: new Date().toISOString(),
  };

  const requestId = res.locals?.requestId;
  if (typeof requestId === 'string' && requestId.length > 0) {
    body.requestId = requestId;
  }

  if (options.details !== undefined) {
    body.details = options.details;
  }

  return res.status(statusCode).json(body);
};

export const sendNotFound = (res: Response, message = 'Resource not found') => {
  return sendError(res, message, 404, { code: 'NOT_FOUND' });
};

export const sendUnauthorized = (res: Response, message = 'Unauthorized') => {
  return sendError(res, message, 401, { code: 'UNAUTHORIZED' });
};

export const sendForbidden = (res: Response, message = 'Forbidden') => {
  return sendError(res, message, 403, { code: 'TENANT_FORBIDDEN' });
};

export const sendValidationError = (res: Response, errors: unknown[]) => {
  return sendError(res, 'Validation error', 400, {
    code: 'VALIDATION_ERROR',
    errors,
  });
};
