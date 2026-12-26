import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';
import { config } from '../../config/env';
import { logger } from '../utils/logger/logger';

let sdk: NodeSDK | undefined;

const tracesEndpoint = (endpoint: string): string => {
  const trimmed = endpoint.replace(/\/+$/, '');
  return trimmed.endsWith('/v1/traces') ? trimmed : `${trimmed}/v1/traces`;
};

/**
 * Start OpenTelemetry before Express/pg/ioredis/BullMQ are imported. The
 * bootstrap files (`register-api`, `register-worker`) are the first imports in
 * server/worker so module-level auto-instrumentation hooks attach before those
 * libraries load. Disabled by default (`OTEL_ENABLED=false`); when enabled the
 * OTLP HTTP endpoint is required by config validation.
 */
export const startTracing = (defaultServiceName: string): void => {
  if (!config.observability.tracing.enabled || sdk) return;

  const endpoint = config.observability.tracing.endpoint;
  if (!endpoint) return;

  const serviceName = config.observability.tracing.serviceName ?? defaultServiceName;
  const resource = resourceFromAttributes({
    [ATTR_SERVICE_NAME]: serviceName,
    'deployment.environment.name': config.env,
  });

  const instrumentations = getNodeAutoInstrumentations({
    '@opentelemetry/instrumentation-fs': { enabled: false },
    '@opentelemetry/instrumentation-dns': { enabled: false },
    '@opentelemetry/instrumentation-net': { enabled: false },
    '@opentelemetry/instrumentation-winston': { enabled: false },
    '@opentelemetry/instrumentation-host-metrics': { enabled: false },
  });

  sdk = new NodeSDK({
    resource,
    traceExporter: new OTLPTraceExporter({ url: tracesEndpoint(endpoint) }),
    instrumentations,
    metricReaders: [],
  });

  try {
    sdk.start();
    logger.info('OpenTelemetry tracing started', {
      serviceName,
      endpoint: tracesEndpoint(endpoint),
    });
  } catch (error) {
    sdk = undefined;
    logger.error('Failed to start OpenTelemetry tracing', {
      message: (error as Error).message,
    });
  }
};

export const shutdownTracing = async (): Promise<void> => {
  if (!sdk) return;
  const active = sdk;
  sdk = undefined;
  try {
    await active.shutdown();
  } catch (error) {
    logger.warn('Error shutting down OpenTelemetry tracing', {
      message: (error as Error).message,
    });
  }
};
