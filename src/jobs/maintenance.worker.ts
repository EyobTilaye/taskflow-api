import { Job, Worker } from 'bullmq';
import { QUEUE_NAMES } from '../lib/queue';
import { createBullConnection } from '../lib/redis';
import { logger } from '../shared/utils/logger/logger';
import { runMaintenanceCleanup } from './maintenance.job';
import { runInJobContext } from '../shared/observability/job-context';

export const processMaintenanceJob = async (job: Job): Promise<void> =>
  runInJobContext(job, QUEUE_NAMES.maintenance, async () => {
    if (job.name !== 'cleanup') {
      logger.warn('Unknown maintenance job', { name: job.name });
      return;
    }
    await runMaintenanceCleanup();
  });

export const createMaintenanceWorker = (): Worker =>
  new Worker(QUEUE_NAMES.maintenance, processMaintenanceJob, {
    connection: createBullConnection(),
    concurrency: 1,
  });
