import { Request, Response, NextFunction } from 'express';
import { ZodType, ZodError } from 'zod';
import { sendValidationError } from '../utils/response';

export const validate = (schema: ZodType, target: 'body' | 'query' | 'params' = 'body') => {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      // Parse the data
      const validatedData = await schema.parseAsync(req[target]);

      // Replace with validated data (sanitized).
      // Express 5 defines req.query as a getter on the prototype, so a plain
      // assignment throws; shadow it with an own property instead.
      if (target === 'query') {
        Object.defineProperty(req, 'query', {
          value: validatedData,
          writable: true,
          configurable: true,
          enumerable: true,
        });
      } else {
        req[target] = validatedData;
      }

      next();
    } catch (error: unknown) {
      if (error instanceof ZodError) {
        // Format errors properly
        const formattedErrors = error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
          code: issue.code,
        }));

        return sendValidationError(res, formattedErrors);
      }

      next(error);
    }
  };
};