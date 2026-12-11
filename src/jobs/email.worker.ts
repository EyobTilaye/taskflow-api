import { Job, Worker } from 'bullmq';
import { config } from '../config/env';
import { QUEUE_NAMES } from '../lib/queue';
import { createBullConnection } from '../lib/redis';
import { mailer } from '../shared/mailer/mailer';
import { logger } from '../shared/utils/logger/logger';
import { InviteEmailJob } from './email.job';

export const processEmailJob = async (job: Job): Promise<void> => {
  if (job.name !== 'invite') {
    logger.warn('Unknown email job', { name: job.name });
    return;
  }

  const data = job.data as InviteEmailJob;
  await mailer.send({
    to: data.to,
    subject: `You were added to ${data.organizationName}`,
    text: `You now have the ${data.role} role in ${data.organizationName}.`,
  });
};

export const createEmailWorker = (): Worker =>
  new Worker(QUEUE_NAMES.emails, processEmailJob, {
    connection: createBullConnection(),
    concurrency: config.queue.concurrency,
  });
