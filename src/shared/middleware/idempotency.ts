import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { NextFunction, Request, RequestHandler, Response } from 'express';
import { config } from '../../config/env';
import { BadRequestError, ConflictError } from '../types/errors';
import { logger } from '../utils/logger/logger';
import * as idempotencyRepository from '../idempotency/idempotency.repository';

const sortValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(sortValue);
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, key) => {
        acc[key] = sortValue((value as Record<string, unknown>)[key]);
        return acc;
      }, {});
  }
  return value;
};

const hashRequest = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(sortValue(value))).digest('hex');

const normalizedPath = (req: Request): string => req.originalUrl.split('?')[0];

/**
 * P3-5: replay the original response for a repeated POST create carrying the
 * same `Idempotency-Key`. Keys are scoped to the authenticated user and stored
 * with a TTL. A key reused with a different payload/route is a conflict.
 */
export const idempotency = (): RequestHandler => {
  return (req: Request, res: Response, next: NextFunction): void => {
    void (async () => {
      try {
        const key = req.get('Idempotency-Key');
        if (!key) {
          next();
          return;
        }

        if (!req.user) {
          next();
          return;
        }

        if (key.length > config.idempotency.maxKeyLength) {
          throw new BadRequestError(
            `Idempotency-Key must be at most ${config.idempotency.maxKeyLength} characters`,
          );
        }

        const method = req.method.toUpperCase();
        const path = normalizedPath(req);
        const requestHash = hashRequest({ method, path, body: req.body, params: req.params });

        const existing = await idempotencyRepository.findByUserAndKey(req.user.userId, key);

        if (existing) {
          if (existing.expiresAt.getTime() <= Date.now()) {
            await idempotencyRepository.remove(existing.id);
          } else if (
            existing.method !== method ||
            existing.path !== path ||
            existing.requestHash !== requestHash
          ) {
            throw new ConflictError(
              'Idempotency-Key was already used with a different request',
            );
          } else {
            res.setHeader('Idempotent-Replayed', 'true');
            res.status(existing.statusCode).json(existing.responseBody);
            return;
          }
        }

        const originalJson = res.json.bind(res);
        res.json = ((body: unknown) => {
          const statusCode = res.statusCode;

          // Only successful mutations are replayable; validation and auth
          // failures must be retried normally.
          if (statusCode < 200 || statusCode >= 300) {
            return originalJson(body);
          }

          void idempotencyRepository
            .save({
              key,
              userId: req.user!.userId,
              method,
              path,
              requestHash,
              statusCode,
              responseBody: (body ?? {}) as Prisma.InputJsonValue,
              expiresAt: new Date(Date.now() + config.idempotency.ttlMs),
            })
            .then(() => originalJson(body))
            .catch((error: unknown) => {
              logger.error('Failed to persist idempotency key', {
                error: error instanceof Error ? error.message : String(error),
                requestId: req.requestId,
              });
              originalJson(body);
            });

          return res;
        }) as Response['json'];

        next();
      } catch (error) {
        next(error);
      }
    })();
  };
};
