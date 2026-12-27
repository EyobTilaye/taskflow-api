import type { Job } from 'bullmq';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getLogMetadata, logger } from '../../shared/utils/logger/logger';
import { getContext, runWithContext } from '../../shared/observability/context';
import {
  captureJobContext,
  parseTraceparent,
  runInJobContext,
  withJobContext,
} from '../../shared/observability/job-context';
import {
  redactSensitiveValue,
  REDACTED,
} from '../../shared/observability/redaction';
import { redactSentryEvent } from '../../shared/observability/error-tracking';

const TRACE_ID = 'a'.repeat(32);
const SPAN_ID = 'b'.repeat(16);

const mockJob = (data: unknown, overrides: Record<string, unknown> = {}): Job =>
  ({
    id: 'job-42',
    name: 'recalculate',
    data,
    attemptsMade: 1,
    ...overrides,
  }) as unknown as Job;

describe('observability context propagation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('omits job context outside a request and includes request/trace data inside one', () => {
    expect(captureJobContext()).toBeUndefined();
    expect(withJobContext({ projectId: 'p1' })).toEqual({ projectId: 'p1' });

    const payload = runWithContext(
      {
        requestId: 'req-123',
        userId: 'user-1',
        organizationId: 'org-1',
        traceId: TRACE_ID,
        spanId: SPAN_ID,
      },
      () => withJobContext({ projectId: 'p2' }),
    );

    expect(payload).toEqual({
      projectId: 'p2',
      context: {
        requestId: 'req-123',
        userId: 'user-1',
        organizationId: 'org-1',
        traceparent: `00-${TRACE_ID}-${SPAN_ID}-01`,
      },
    });
    expect(parseTraceparent(payload.context?.traceparent)).toEqual({
      traceId: TRACE_ID,
      spanId: SPAN_ID,
    });
  });

  it('restores request and trace context around a worker job and its logs', async () => {
    const info = vi.spyOn(logger, 'info').mockImplementation(
      (() => undefined) as unknown as typeof logger.info,
    );
    const job = mockJob({
      projectId: 'p3',
      context: {
        requestId: 'req-456',
        userId: 'user-2',
        organizationId: 'org-2',
        traceparent: `00-${TRACE_ID}-${SPAN_ID}-01`,
      },
    });

    const seen = await runInJobContext(job, 'project-metrics', async () => {
      const current = getContext();
      logger.info('worker log');
      return current;
    });

    expect(seen).toMatchObject({
      requestId: 'req-456',
      userId: 'user-2',
      organizationId: 'org-2',
      jobId: 'job-42',
      attempt: 2,
      traceId: TRACE_ID,
    });
    expect(seen?.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(info).toHaveBeenCalledWith('worker log');
  });

  it('stamps request, job, and trace ids onto worker log metadata', async () => {
    const metadata = await runInJobContext(
      mockJob({
        context: {
          requestId: 'req-log',
          traceparent: `00-${TRACE_ID}-${SPAN_ID}-01`,
        },
      }),
      'emails',
      async () => getLogMetadata(),
    );

    expect(metadata).toMatchObject({
      requestId: 'req-log',
      jobId: 'job-42',
      attempt: 2,
      traceId: TRACE_ID,
      spanId: SPAN_ID,
    });
  });

  it('continues a job without a context and rethrows worker failures', async () => {
    const job = mockJob({ projectId: 'p4' }, { id: undefined, attemptsMade: 0 });

    const seen = await runInJobContext(job, 'project-metrics', async () => getContext());
    expect(seen?.requestId).toBe('job-unknown');
    expect(seen?.attempt).toBe(1);

    await expect(
      runInJobContext(mockJob({ context: { requestId: 'req-fail' } }), 'emails', async () => {
        throw new Error('worker exploded');
      }),
    ).rejects.toThrow('worker exploded');
  });

  it('redacts secrets recursively for logs and Sentry events', () => {
    const input = {
      email: 'user@example.com',
      password: 'hunter2',
      nested: {
        authorization: 'Bearer abc',
        webhookSecret: 'whsec',
        cookie: 'session=1',
        safe: 'visible',
      },
      list: [{ tokenHash: 'hash' }, { refreshToken: 'refresh' }],
      encryptionKey: 'base64-key',
      'x-taskflow-signature': 'sha256=abc',
    };

    expect(redactSensitiveValue(input)).toEqual({
      email: 'user@example.com',
      password: REDACTED,
      nested: {
        authorization: REDACTED,
        webhookSecret: REDACTED,
        cookie: REDACTED,
        safe: 'visible',
      },
      list: [{ tokenHash: REDACTED }, { refreshToken: REDACTED }],
      encryptionKey: REDACTED,
      'x-taskflow-signature': REDACTED,
    });

    const event = redactSentryEvent({
      type: undefined,
      request: {
        headers: { authorization: 'Bearer secret', 'user-agent': 'vitest' },
        cookies: { session: 'secret' },
      },
      extra: { password: 'secret', resetToken: 'raw-token', ok: true },
    });
    expect(event.request?.headers?.authorization).toBe(REDACTED);
    expect(event.request?.headers?.['user-agent']).toBe('vitest');
    expect(event.request?.cookies).toBe(REDACTED);
    expect(event.extra?.password).toBe(REDACTED);
    expect(event.extra?.resetToken).toBe(REDACTED);
    expect(event.extra?.ok).toBe(true);
  });
});
