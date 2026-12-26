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

for (const worker of workers) {
  worker.on('completed', (job) => {
    logger.info('Job completed', { queue: worker.name, jobId: job.id });
  });
  worker.on('failed', (job, error) => {
    logger.error('Job failed', {
      queue: worker.name,
      jobId: job?.id,
      message: error.message,
    });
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
    await closeQueues();
    await closeRedis();
    await prisma.$disconnect();
    clearTimeout(forceExit);
    logger.info('Worker shutdown complete');
    process.exit(0);
  } catch (error) {
    clearTimeout(forceExit);
    logger.error('Error during worker shutdown:', error);
    process.exit(1);
  }
};

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

void scheduleMaintenance();
void scheduleWebhookOutboxSweeper();

logger.info('Worker started', { workers: workers.map((worker) => worker.name) });
