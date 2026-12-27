import { config } from '../config/env';
import { getQueue, QUEUE_NAMES } from '../lib/queue';
import { logger } from '../shared/utils/logger/logger';
import { mailer } from '../shared/mailer/mailer';
import { withJobContext, type JobContext } from '../shared/observability/job-context';
import {
  inviteMessage,
  passwordResetMessage,
  verifyEmailMessage,
} from '../shared/mailer/templates';

export interface InviteEmailJob {
  to: string;
  organizationName: string;
  role: string;
  context?: JobContext;
}

export interface VerifyEmailJob {
  to: string;
  token: string;
  context?: JobContext;
}

export interface PasswordResetJob {
  to: string;
  token: string;
  context?: JobContext;
}

export const enqueueInviteEmail = async (data: InviteEmailJob): Promise<void> => {
  if (!config.queue.enabled) return;
  try {
    await getQueue(QUEUE_NAMES.emails).add('invite', withJobContext(data));
  } catch (error) {
    logger.warn('Failed to enqueue invite email', {
      message: (error as Error).message,
      to: data.to,
    });
  }
};

/**
 * Verification and reset tokens transiently exist in the queue payload (and in
 * the worker process while building the message). They are never logged and
 * are removed when BullMQ trims the completed job. With the queue disabled
 * (dev/test) the message is handed to the mailer directly instead.
 */
export const enqueueVerifyEmail = async (data: VerifyEmailJob): Promise<void> => {
  if (!config.queue.enabled) {
    await mailer.send(verifyEmailMessage(data.to, data.token));
    return;
  }
  try {
    await getQueue(QUEUE_NAMES.emails).add('verify-email', withJobContext(data));
  } catch (error) {
    logger.warn('Failed to enqueue verification email', {
      message: (error as Error).message,
      to: data.to,
    });
  }
};

export const enqueuePasswordReset = async (data: PasswordResetJob): Promise<void> => {
  if (!config.queue.enabled) {
    await mailer.send(passwordResetMessage(data.to, data.token));
    return;
  }
  try {
    await getQueue(QUEUE_NAMES.emails).add('password-reset', withJobContext(data));
  } catch (error) {
    logger.warn('Failed to enqueue password reset email', {
      message: (error as Error).message,
      to: data.to,
    });
  }
};

/**
 * Convenience for callers that only have organization invite details; keeps
 * the message template in one place.
 */
export const inviteMessageFor = inviteMessage;
