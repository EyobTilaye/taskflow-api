import './shared/observability/register-worker';
import { Worker } from 'bullmq';
import { config } from './config/env';
import { createEmailWorker } from './jobs/email.worker';
import { createMetricsWorker } from './jobs/metrics.worker';
import { createMaintenanceWorker } from './jobs/maintenance.worker';
import { scheduleMaintenance } from './jobs/maintenance.job';
import { createWebhookWorker } from './jobs/webhook.worker';
import { scheduleWebhookOutboxSweeper } from './jobs/webhook.job';
import { closeQueues } from './lib/queue';
import { prisma } from './lib/prisma';
import { closeRedis } from './lib/redis';
import { logger } from './shared/utils/logger/logger';
import {
  captureException,
  initErrorTracking,
  shutdownErrorTracking,
} from './shared/observability/error-tracking';
import { shutdownTracing } from './shared/observability/tracing';
import {
  bullmqJobsActive,
  recordBullmqJob,
} from './shared/observability/metrics';
import {
  startMetricsServer,
  type MetricsServerHandle,
} from './shared/observability/metrics-server';

initErrorTracking();

if (!config.queue.enabled) {
  logger.warn('QUEUE_ENABLED=false; worker exiting');
  process.exit(0);
}

const workers: Worker[] = [
  createEmailWorker(),
  createWebhookWorker(),
  createMetricsWorker(),
  createMaintenanceWorker(),
];

let metricsServer: MetricsServerHandle | undefined;

const jobStarts = new Map<string, bigint>();

const jobStartKey = (queue: string, jobId: string | undefined): string | undefined =>
  jobId === undefined ? undefined : `${queue}:${jobId}`;

const finishJobMetric = (queue: string, jobId: string | undefined, status: 'completed' | 'failed'): void => {
  bullmqJobsActive.dec({ queue });
  const key = jobStartKey(queue, jobId);
  const startedAt = key ? jobStarts.get(key) : undefined;
  if (key) jobStarts.delete(key);
  const durationSeconds =
    startedAt === undefined ? undefined : Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;
  recordBullmqJob(queue, status, durationSeconds);
};

for (const worker of workers) {
  worker.on('active', (job) => {
    bullmqJobsActive.inc({ queue: worker.name });
    const key = jobStartKey(worker.name, job.id);
    if (key) jobStarts.set(key, process.hrtime.bigint());
  });
  worker.on('completed', (job) => {
    finishJobMetric(worker.name, job.id, 'completed');
    logger.info('Job completed', { queue: worker.name, jobId: job.id });
  });
  worker.on('failed', (job, error) => {
    finishJobMetric(worker.name, job?.id, 'failed');
    logger.error('Job failed', {
      queue: worker.name,
      jobId: job?.id,
      message: error.message,
    });
    captureException(error, {
      queue: worker.name,
      jobName: job?.name,
      jobId: job?.id === undefined ? undefined : String(job.id),
    });
  });
  worker.on('error', (error) => {
    logger.error('Worker error', { queue: worker.name, message: error.message });
    captureException(error, { queue: worker.name, phase: 'worker' });
  });
}

let shuttingDown = false;

const shutdown = async (signal: string): Promise<void> => {
  if (shuttingDown) {
    logger.warn('Worker shutdown already in progress; ignoring duplicate signal', { signal });
    return;
  }
  shuttingDown = true;
  logger.info(`Worker received ${signal}; shutting down`);

  // Hard deadline for worker.close() and shared-client cleanup.
  const forceExit = setTimeout(() => {
    logger.error('Worker shutdown timed out; forcing exit', {
      timeoutMs: config.shutdown.timeoutMs,
    });
    process.exit(1);
  }, config.shutdown.timeoutMs);

  try {
    await Promise.all(workers.map((worker) => worker.close()));
    await metricsServer?.close();
    await closeQueues();
    await closeRedis();
    await prisma.$disconnect();
    await Promise.all([shutdownTracing(), shutdownErrorTracking()]);
    clearTimeout(forceExit);
    logger.info('Worker shutdown complete');
    process.exit(0);
  } catch (error) {
    clearTimeout(forceExit);
    logger.error('Error during worker shutdown:', error);
    captureException(error, { phase: 'shutdown' });
    await Promise.all([shutdownTracing(), shutdownErrorTracking()]);
    process.exit(1);
  }
};

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

process.on('uncaughtException', (error) => {
  logger.error('Uncaught Exception:', error);
  captureException(error, { phase: 'uncaughtException' });
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled Rejection:', reason);
  captureException(reason, { phase: 'unhandledRejection' });
  process.exit(1);
});

void startMetricsServer()
  .then((handle) => {
    metricsServer = handle;
  })
  .catch((error: Error) => {
    logger.error('Failed to start worker metrics server', { message: error.message });
  });
void scheduleMaintenance();
void scheduleWebhookOutboxSweeper();

logger.info('Worker started', { workers: workers.map((worker) => worker.name) });
