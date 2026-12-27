export type ApiErrorCode =
  | 'VALIDATION_ERROR'
  | 'STALE_VERSION'
  | 'TENANT_FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE'
  | 'INTERNAL'
  | 'UNAUTHORIZED';

export const errorCodeForStatus = (statusCode: number): ApiErrorCode => {
  switch (statusCode) {
    case 400:
      return 'VALIDATION_ERROR';
    case 401:
      return 'UNAUTHORIZED';
    case 403:
      return 'TENANT_FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 429:
      return 'RATE_LIMITED';
    case 503:
      return 'SERVICE_UNAVAILABLE';
    default:
      return 'INTERNAL';
  }
};

export interface AppErrorOptions {
  code?: ApiErrorCode;
  errors?: unknown[];
  details?: Record<string, unknown>;
  isOperational?: boolean;
}

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: ApiErrorCode;
  public readonly errors?: unknown[];
  public readonly details?: Record<string, unknown>;
  public readonly isOperational: boolean;

  constructor(message: string, statusCode: number = 400, options: AppErrorOptions = {}) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = options.code ?? errorCodeForStatus(statusCode);
    this.errors = options.errors;
    this.details = options.details;
    this.isOperational = options.isOperational ?? true;
    Error.captureStackTrace(this, this.constructor);
  }
}


export class ValidationError extends AppError {
  constructor(errors: unknown[], details?: Record<string, unknown>) {
    super('Validation failed', 400, { code: 'VALIDATION_ERROR', errors, details });
    this.name = 'ValidationError';
  }
}


export class BadRequestError extends AppError {
  constructor(message: string = 'Bad request', code: ApiErrorCode = 'VALIDATION_ERROR') {
    super(message, 400, { code });
    this.name = 'BadRequestError';
  }
}


export class AuthenticationError extends AppError {
  constructor(message: string = 'Not authenticated') {
    super(message, 401, { code: 'UNAUTHORIZED' });
    this.name = 'AuthenticationError';
  }
}


export class AuthorizationError extends AppError {
  constructor(message: string = 'Not authorized', code: ApiErrorCode = 'TENANT_FORBIDDEN') {
    super(message, 403, { code });
    this.name = 'AuthorizationError';
  }
}


export class NotFoundError extends AppError {
  constructor(resourceOrMessage: string = 'Resource') {
    const message = /not found/i.test(resourceOrMessage)
      ? resourceOrMessage
      : `${resourceOrMessage} not found`;
    super(message, 404, { code: 'NOT_FOUND' });
    this.name = 'NotFoundError';
  }
}


export class ConflictError extends AppError {
  constructor(
    message: string = 'Resource already exists',
    options: { code?: ApiErrorCode; details?: Record<string, unknown> } = {},
  ) {
    super(message, 409, { code: options.code ?? 'CONFLICT', details: options.details });
    this.name = 'ConflictError';
  }
}


export class StaleVersionError extends ConflictError {
  constructor(currentVersion: number, message: string = 'Task was modified by someone else') {
    super(message, { code: 'STALE_VERSION', details: { currentVersion } });
    this.name = 'StaleVersionError';
  }
}


const originalErrorMessage = (originalError: unknown): string | undefined => {
  if (originalError === undefined) return undefined;
  if (originalError instanceof Error) return originalError.message;
  if (
    typeof originalError === 'object' &&
    originalError !== null &&
    'message' in originalError &&
    typeof originalError.message === 'string'
  ) {
    return originalError.message;
  }
  return String(originalError);
};

export class ServiceUnavailableError extends AppError {
  constructor(message: string = 'Service temporarily unavailable') {
    super(message, 503, { code: 'SERVICE_UNAVAILABLE' });
    this.name = 'ServiceUnavailableError';
  }
}

export class DatabaseError extends AppError {
  constructor(message: string = 'Database error', originalError?: unknown) {
    const detail = originalErrorMessage(originalError);
    super(message, 500, {
      code: 'INTERNAL',
      errors: detail === undefined ? undefined : [detail],
    });
    this.name = 'DatabaseError';
  }
}
