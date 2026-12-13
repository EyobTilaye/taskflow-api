import { Job, Worker } from 'bullmq';
import { config } from '../config/env';
import { QUEUE_NAMES } from '../lib/queue';
import { createBullConnection } from '../lib/redis';
import * as repository from '../modules/webhook/webhook.repository';
import { logger } from '../shared/utils/logger/logger';
import { signWebhookPayload } from '../shared/utils/webhook-signature';
import { webhookUrlError } from '../shared/utils/webhook-url';
import { TaskDoneWebhookJob } from './webhook.job';

/**
 * Fan out one `task.done` event to every active endpoint of the organization.
 * Each attempt is persisted before the HTTP call, so a crash mid-delivery still
 * leaves a PENDING row behind instead of silently losing the event.
 */
export const processWebhookJob = async (job: Job): Promise<void> => {
  if (job.name !== 'task.done') {
    logger.warn('Unknown webhook job', { name: job.name });
    return;
  }

  const data = job.data as TaskDoneWebhookJob;
  const endpoints = await repository.findActiveByOrganizationAndEvent(
    data.organizationId,
    'task.done',
  );

  const payload = {
    event: 'task.done',
    organizationId: data.organizationId,
    projectId: data.projectId,
    task: { id: data.taskId, title: data.title },
    actorId: data.actorId,
    occurredAt: new Date().toISOString(),
  };
  const body = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const failures: Error[] = [];

  for (const endpoint of endpoints) {
    const delivery = await repository.createDelivery({
      endpointId: endpoint.id,
      event: 'task.done',
      payload,
    });

    // Rows created before URL validation existed (or by direct DB writes) must
    // not be fetched. Configuration errors are not retried: they need a fix.
    const urlError = webhookUrlError(endpoint.url);
    if (urlError) {
      logger.warn('Skipping webhook with a disallowed URL', {
        webhookId: endpoint.id,
        message: urlError,
      });
      await repository.updateDelivery(delivery.id, {
        status: 'FAILED',
        attempts: job.attemptsMade + 1,
        lastError: urlError,
      });
      continue;
    }

    let responseStatus: number | null = null;
    let responseBody: string | null = null;

    try {
      const response = await fetch(endpoint.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-taskflow-event': 'task.done',
          'x-taskflow-delivery': delivery.id,
          'x-taskflow-timestamp': timestamp,
          'x-taskflow-signature': `sha256=${signWebhookPayload(endpoint.secret, timestamp, body)}`,
        },
        body,
        signal: AbortSignal.timeout(config.webhooks.timeoutMs),
      });

      responseStatus = response.status;
      responseBody = (await response.text()).slice(0, 2000);
      if (!response.ok) {
        throw new Error(`Webhook responded ${response.status}`);
      }
      await repository.updateDelivery(delivery.id, {
        status: 'SUCCESS',
        responseStatus,
        responseBody,
        attempts: job.attemptsMade + 1,
        deliveredAt: new Date(),
      });
    } catch (error) {
      const message = (error as Error).message;
      failures.push(error as Error);
      await repository.updateDelivery(delivery.id, {
        status: 'FAILED',
        responseStatus,
        responseBody,
        attempts: job.attemptsMade + 1,
        lastError: message,
      });
    }
  }

  // Throwing lets BullMQ apply attempts/backoff; every endpoint was still
  // attempted exactly once per job run.
  if (failures.length > 0) {
    throw new Error(`${failures.length} webhook delivery attempt(s) failed`);
  }
};

export const createWebhookWorker = (): Worker =>
  new Worker(QUEUE_NAMES.webhooks, processWebhookJob, {
    connection: createBullConnection(),
    concurrency: config.queue.concurrency,
  });
