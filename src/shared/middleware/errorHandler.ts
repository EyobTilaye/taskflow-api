import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { logger } from '../utils/logger/logger';
import { sendError } from '../utils/response';
export const errorHandler = (
  err: any,
  req: Request,
  res: Response,
  _next: NextFunction
) => {
  logger.error(err.message, {
    stack: err.stack,
    path: req.path,
    method: req.method,
    ip: req.ip,
    requestId: req.requestId,
  });

  // Our custom errors
  if (err.statusCode) {
    return sendError(res, err.message, err.statusCode, {
      code: err.code,
      errors: err.errors || [],
      details: err.details,
    });
  }

  // Prisma errors
  if (err.code === 'P2002') {
    return sendError(res, 'A record with this value already exists', 409, {
      code: 'CONFLICT',
    });
  }
  if (err.code === 'P2025') {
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
  const statusCode = 500;
  const message = process.env.NODE_ENV === 'production'
    ? 'Internal server error'
    : err.message;

  return sendError(res, message, statusCode, { code: 'INTERNAL' });
};
