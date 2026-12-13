import { config } from '../config/env';
import { getQueue, QUEUE_NAMES } from '../lib/queue';
import { logger } from '../shared/utils/logger/logger';

export interface TaskDoneWebhookJob {
  organizationId: string;
  projectId: string;
  taskId: string;
  title: string;
  actorId: string;
}

/**
 * Best-effort enqueue: a queue outage must never fail the task update that
 * produced the event. Delivery rows created by the worker are the audit trail.
 */
export const enqueueTaskDoneWebhook = async (data: TaskDoneWebhookJob): Promise<void> => {
  if (!config.queue.enabled) return;
  try {
    await getQueue(QUEUE_NAMES.webhooks).add('task.done', data, {
      attempts: config.webhooks.maxAttempts,
      backoff: { type: 'exponential', delay: 1000 },
    });
  } catch (error) {
    logger.warn('Failed to enqueue task.done webhook', {
      message: (error as Error).message,
      taskId: data.taskId,
    });
  }
};
