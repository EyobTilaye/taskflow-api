import { randomUUID } from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import { trace } from '@opentelemetry/api';
import { runWithContext } from '../observability/context';

const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * P3-6: every response carries an X-Request-Id. A syntactically safe client
 * value is preserved for cross-service tracing; otherwise a fresh UUID is
 * generated. Errors include the same id in their JSON body.
 */
export const requestIdMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  const incoming = req.headers['x-request-id'];
  const requestId =
    typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();

  req.requestId = requestId;
  res.locals.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const spanContext = trace.getActiveSpan()?.spanContext();
  runWithContext(
    {
      requestId,
      ...(spanContext && trace.isSpanContextValid(spanContext)
        ? { traceId: spanContext.traceId, spanId: spanContext.spanId }
        : {}),
    },
    () => next(),
  );
};
