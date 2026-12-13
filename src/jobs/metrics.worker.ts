import { Job, Worker } from 'bullmq';
import { config } from '../config/env';
import { QUEUE_NAMES } from '../lib/queue';
import { createBullConnection } from '../lib/redis';
import { cacheProjectMetrics, computeProjectMetrics } from '../modules/project/project.metrics';
import { ProjectMetricsJob } from './metrics.job';

export const processMetricsJob = async (job: Job): Promise<void> => {
  const { projectId } = job.data as ProjectMetricsJob;
  const metrics = await computeProjectMetrics(projectId);
  await cacheProjectMetrics(metrics);
};

export const createMetricsWorker = (): Worker =>
  new Worker(QUEUE_NAMES.projectMetrics, processMetricsJob, {
    connection: createBullConnection(),
    concurrency: config.queue.concurrency,
  });
