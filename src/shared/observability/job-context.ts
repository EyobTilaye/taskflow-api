import { context, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import type { Job } from 'bullmq';
import { getContext, runWithContext, type RequestContext } from './context';
import { logger } from '../utils/logger/logger';

/**
 * Correlation payload attached to BullMQ job data alongside the job's own
 * fields. It carries the originating request id/user/org and the W3C trace
 * carrier so worker logs and spans join the producer trace.
 */
export interface JobContext {
  requestId?: string;
  userId?: string;
  organizationId?: string;
  traceparent?: string;
  tracestate?: string;
}

export interface JobDataWithContext {
  context?: JobContext;
}

const TRACEPARENT_PATTERN = /^[0-9a-f]{2}-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;

export const parseTraceparent = (
  traceparent?: string,
): { traceId: string; spanId: string } | undefined => {
  if (!traceparent) return undefined;
  const match = TRACEPARENT_PATTERN.exec(traceparent.trim());
  if (!match) return undefined;
  if (/^0+$/.test(match[1]) || /^0+$/.test(match[2])) return undefined;
  return { traceId: match[1], spanId: match[2] };
};

const activeTraceCarrier = (): Record<string, string> => {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  if (!carrier.traceparent) {
    const current = getContext();
    if (current?.traceId && current.spanId) {
      carrier.traceparent = `00-${current.traceId}-${current.spanId}-01`;
    }
  }
  return carrier;
};

/**
 * Capture the active request/AsyncLocalStorage context and trace carrier for a
 * job payload. Returns undefined when there is nothing to propagate so direct
 * tests and non-HTTP callers keep their existing payload shape.
 */
export const captureJobContext = (): JobContext | undefined => {
  const current = getContext();
  const carrier = activeTraceCarrier();
  const result: JobContext = {};

  if (current?.requestId) result.requestId = current.requestId;
  if (current?.userId) result.userId = current.userId;
  if (current?.organizationId) result.organizationId = current.organizationId;
  if (carrier.traceparent) result.traceparent = carrier.traceparent;
  if (carrier.tracestate) result.tracestate = carrier.tracestate;

  return Object.keys(result).length > 0 ? result : undefined;
};

export const withJobContext = <T extends object>(data: T): T & JobDataWithContext => {
  const jobContext = captureJobContext();
  return jobContext ? { ...data, context: jobContext } : data;
};

/**
 * Restore RequestContext and the OTel parent context around a worker job,
 * create a CONSUMER span for the job, and stamp trace/job ids onto logs.
 */
export const runInJobContext = async <T>(
  job: Job,
  queueName: string,
  fn: () => Promise<T>,
): Promise<T> => {
  const data = (job.data ?? {}) as JobDataWithContext;
  const jobContext = data.context ?? {};
  const carrier: Record<string, string> = {};
  if (jobContext.traceparent) carrier.traceparent = jobContext.traceparent;
  if (jobContext.tracestate) carrier.tracestate = jobContext.tracestate;

  const parentContext =
    Object.keys(carrier).length > 0
      ? propagation.extract(context.active(), carrier)
      : context.active();

  const tracer = trace.getTracer('taskflow-jobs');
  const jobName = job.name ?? 'unknown';
  const span = tracer.startSpan(
    `${queueName}.${jobName}`,
    {
      kind: SpanKind.CONSUMER,
      attributes: {
        'messaging.system': 'bullmq',
        'messaging.destination.name': queueName,
        'messaging.operation.type': 'process',
        'messaging.message.id': job.id !== undefined ? String(job.id) : '',
        'code.job.name': jobName,
      },
    },
    parentContext,
  );

  const spanContext = span.spanContext();
  const parsed = parseTraceparent(jobContext.traceparent);
  const requestContext: RequestContext = {
    requestId: jobContext.requestId ?? `job-${job.id ?? 'unknown'}`,
    ...(jobContext.userId ? { userId: jobContext.userId } : {}),
    ...(jobContext.organizationId ? { organizationId: jobContext.organizationId } : {}),
    ...(job.id !== undefined ? { jobId: String(job.id) } : {}),
    attempt: (job.attemptsMade ?? 0) + 1,
    ...(trace.isSpanContextValid(spanContext)
      ? { traceId: spanContext.traceId, spanId: spanContext.spanId }
      : parsed
        ? { traceId: parsed.traceId, spanId: parsed.spanId }
        : {}),
  };

  let failed = false;
  try {
    const result = await context.with(trace.setSpan(parentContext, span), () =>
      runWithContext(requestContext, () => fn()),
    );
    span.setStatus({ code: SpanStatusCode.OK });
    return result;
  } catch (error) {
    failed = true;
    span.recordException(error instanceof Error ? error : String(error));
    span.setStatus({
      code: SpanStatusCode.ERROR,
      message: error instanceof Error ? error.message : String(error),
    });
    logger.warn('Job failed inside traced context', {
      queue: queueName,
      jobName,
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    throw error;
  } finally {
    if (!failed) span.setStatus({ code: SpanStatusCode.OK });
    span.end();
  }
};
