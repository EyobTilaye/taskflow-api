import { Job, Worker } from 'bullmq';
import { config } from '../config/env';
import { QUEUE_NAMES } from '../lib/queue';
import { createBullConnection } from '../lib/redis';
import { mailer } from '../shared/mailer/mailer';
import {
  inviteMessage,
  passwordResetMessage,
  verifyEmailMessage,
} from '../shared/mailer/templates';
import { logger } from '../shared/utils/logger/logger';
import { InviteEmailJob, PasswordResetJob, VerifyEmailJob } from './email.job';
import { runInJobContext } from '../shared/observability/job-context';

export const processEmailJob = async (job: Job): Promise<void> =>
  runInJobContext(job, QUEUE_NAMES.emails, async () => {
    switch (job.name) {
      case 'invite': {
        const data = job.data as InviteEmailJob;
        await mailer.send(inviteMessage(data.to, data.organizationName, data.role));
        return;
      }
      case 'verify-email': {
        const data = job.data as VerifyEmailJob;
        await mailer.send(verifyEmailMessage(data.to, data.token));
        return;
      }
      case 'password-reset': {
        const data = job.data as PasswordResetJob;
        await mailer.send(passwordResetMessage(data.to, data.token));
        return;
      }
      default:
        logger.warn('Unknown email job', { name: job.name });
    }
  });

export const createEmailWorker = (): Worker =>
  new Worker(QUEUE_NAMES.emails, processEmailJob, {
    connection: createBullConnection(),
    concurrency: config.queue.concurrency,
  });
