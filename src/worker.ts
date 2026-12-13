import { Worker } from 'bullmq';
import { config } from './config/env';
import { createEmailWorker } from './jobs/email.worker';
import { createMetricsWorker } from './jobs/metrics.worker';
import { createWebhookWorker } from './jobs/webhook.worker';
import { closeQueues } from './lib/queue';
import { prisma } from './lib/prisma';
import { closeRedis } from './lib/redis';
import { logger } from './shared/utils/logger/logger';

if (!config.queue.enabled) {
  logger.warn('QUEUE_ENABLED=false; worker exiting');
  process.exit(0);
}

const workers: Worker[] = [createEmailWorker(), createWebhookWorker(), createMetricsWorker()];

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

const shutdown = async (signal: string): Promise<void> => {
  logger.info(`Worker received ${signal}; shutting down`);
  await Promise.all(workers.map((worker) => worker.close()));
  await closeQueues();
  await closeRedis();
  await prisma.$disconnect();
  process.exit(0);
};

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

logger.info('Worker started', { workers: workers.map((worker) => worker.name) });
