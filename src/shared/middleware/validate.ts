import { Request, Response, NextFunction } from 'express';
import { ZodType, ZodError } from 'zod';
import { sendValidationError } from '../utils/response';

export const validate = (schema: ZodType, target: 'body' | 'query' | 'params' = 'body') => {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      // Parse the data
      const validatedData = await schema.parseAsync(req[target]);

      // Replace with validated data (sanitized)
      req[target] = validatedData;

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