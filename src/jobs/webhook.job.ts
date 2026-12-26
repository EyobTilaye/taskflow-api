import { config } from '../config/env';
import { getQueue, QUEUE_NAMES } from '../lib/queue';
import { logger } from '../shared/utils/logger/logger';
import { withJobContext, type JobContext } from '../shared/observability/job-context';

export interface WebhookDispatchJob {
  outboxEventId: string;
  context?: JobContext;
}

/**
 * Best-effort enqueue after the outbox row committed. If Redis is down the
 * event stays unprocessed in PostgreSQL and the worker sweeper dispatches it.
 */
export const enqueueWebhookOutbox = async (outboxEventId: string): Promise<void> => {
  if (!config.queue.enabled) return;
  try {
    await getQueue(QUEUE_NAMES.webhooks).add(
      'outbox.dispatch',
      withJobContext({ outboxEventId } satisfies WebhookDispatchJob),
      {
        attempts: config.webhooks.maxAttempts,
        backoff: { type: 'exponential', delay: 1000 },
      },
    );
  } catch (error) {
    logger.warn('Failed to enqueue webhook outbox dispatch', {
      message: (error as Error).message,
      outboxEventId,
    });
  }
};

/** Schedule the repeatable outbox sweeper (idempotent repeat key). */
export const scheduleWebhookOutboxSweeper = async (): Promise<void> => {
  if (!config.queue.enabled) return;
  try {
    await getQueue(QUEUE_NAMES.webhooks).upsertJobScheduler(
      'webhook-outbox-sweep',
      { pattern: '* * * * *' },
      {
        name: 'outbox.sweep',
        data: {},
        opts: { removeOnComplete: 20, removeOnFail: 20 },
      },
    );
  } catch (error) {
    logger.warn('Failed to schedule webhook outbox sweeper', {
      message: (error as Error).message,
    });
  }
};
