import * as Sentry from '@sentry/node';
import { config } from '../../config/env';
import { logger } from '../utils/logger/logger';
import { getContext } from './context';
import { redactSensitiveValue } from './redaction';

let initialized = false;

/**
 * Apply the same recursive redaction rules used by the logger before an error
 * event leaves the process: authorization headers, cookies, passwords, tokens
 * and secrets become `[REDACTED]` at any depth.
 */
export const redactSentryEvent = (event: Sentry.ErrorEvent): Sentry.ErrorEvent =>
  redactSensitiveValue<Sentry.ErrorEvent>(event);

export const initErrorTracking = (): boolean => {
  const dsn = config.observability.errorTracking.dsn;
  if (!dsn || initialized) return initialized;

  Sentry.init({
    dsn,
    environment: config.env,
    tracesSampleRate: 0,
    // OTel owns tracing/context; Sentry only captures errors.
    enableOpenTelemetrySetup: false,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      frameContextLines: 0,
    },
    beforeSend(event) {
      return redactSentryEvent(event);
    },
  });

  initialized = true;
  logger.info('Sentry error tracking initialized', { environment: config.env });
  return true;
};

export const captureException = (
  error: unknown,
  tags: Record<string, string | undefined> = {},
): void => {
  if (!config.observability.errorTracking.dsn || !initialized) return;

  const current = getContext();
  Sentry.withScope((scope) => {
    if (current?.requestId) scope.setTag('requestId', current.requestId);
    if (current?.traceId) scope.setTag('traceId', current.traceId);
    if (current?.jobId) scope.setTag('jobId', current.jobId);
    for (const [key, value] of Object.entries(tags)) {
      if (value !== undefined) scope.setTag(key, value);
    }
    scope.setExtra('context', redactSensitiveValue(current));
    Sentry.captureException(error);
  });
};

export const shutdownErrorTracking = async (): Promise<void> => {
  if (!initialized) return;
  try {
    await Sentry.close(2000);
  } catch (error) {
    logger.warn('Error shutting down Sentry', {
      message: (error as Error).message,
    });
  } finally {
    initialized = false;
  }
};
