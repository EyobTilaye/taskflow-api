import { config } from '../config/env';
import { getQueue, QUEUE_NAMES } from '../lib/queue';
import { logger } from '../shared/utils/logger/logger';

export interface InviteEmailJob {
  to: string;
  organizationName: string;
  role: string;
}

export const enqueueInviteEmail = async (data: InviteEmailJob): Promise<void> => {
  if (!config.queue.enabled) return;
  try {
    await getQueue(QUEUE_NAMES.emails).add('invite', data);
  } catch (error) {
    logger.warn('Failed to enqueue invite email', {
      message: (error as Error).message,
      to: data.to,
    });
  }
};
