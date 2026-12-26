import { Job, Worker } from 'bullmq';
import type { Prisma } from '@prisma/client';
import { config } from '../config/env';
import { QUEUE_NAMES } from '../lib/queue';
import { createBullConnection } from '../lib/redis';
import * as repository from '../modules/webhook/webhook.repository';
import { logger } from '../shared/utils/logger/logger';
import { signWebhookPayload } from '../shared/utils/webhook-signature';
import { sendWebhookRequest, type SafeWebhookRequest, type SafeWebhookResponse } from '../shared/utils/ssrf-safe-http';
import { decryptWebhookSecret } from '../shared/utils/webhook-secrets';
import { webhookUrlError } from '../shared/utils/webhook-url';
import { recordWebhookDelivery } from '../shared/observability/metrics';
import { runInJobContext } from '../shared/observability/job-context';
import { WebhookDispatchJob } from './webhook.job';

export type WebhookSender = (
  url: string,
  request: SafeWebhookRequest,
) => Promise<SafeWebhookResponse>;

export interface DispatchOptions {
  /** Attempts were already incremented by the sweeper claim query. */
  claimed?: boolean;
  deps?: {
    send?: WebhookSender;
    decrypt?: (envelope: string) => string;
  };
}

const MAX_DELIVERY_BODY = 2000;

const deliveryFailure = async (
  deliveryId: string,
  attempts: number,
  message: string,
  response?: { statusCode?: number | null; body?: string | null },
): Promise<void> => {
  await repository.updateDelivery(deliveryId, {
    status: 'FAILED',
    responseStatus: response?.statusCode ?? null,
    responseBody: response?.body ?? null,
    attempts,
    lastError: message,
  });
};

/**
 * Fan one persisted outbox event out to every active endpoint of the
 * organization. Delivery rows are created before the HTTP call and reused on
 * every retry, keeping `x-taskflow-delivery` stable. Secrets are decrypted only
 * at send time.
 */
export const dispatchOutboxEvent = async (
  outboxEventId: string,
  options: DispatchOptions = {},
): Promise<void> => {
  const send = options.deps?.send ?? sendWebhookRequest;
  const decrypt = options.deps?.decrypt ?? decryptWebhookSecret;

  const event = await repository.findOutboxEventById(outboxEventId);
  if (!event || event.processedAt) return;

  if (!options.claimed) {
    const claimed = await repository.incrementOutboxAttempt(outboxEventId);
    if (!claimed) return;
  }

  const endpoints = await repository.findActiveByOrganizationAndEvent(
    event.organizationId,
    event.event,
  );

  const body = JSON.stringify(event.payload);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const failures: Error[] = [];

  for (const endpoint of endpoints) {
    const delivery = await repository.findOrCreateDelivery({
      endpointId: endpoint.id,
      outboxEventId: event.id,
      event: event.event,
      payload: event.payload as Prisma.InputJsonValue,
    });

    // Already delivered on a previous run: retries skip it so a partial fan-out
    // never sends duplicate successful POSTs.
    if (delivery.status === 'SUCCESS') continue;

    const attempts = delivery.attempts + 1;

    // Rows created before URL validation existed (or by direct DB writes) must
    // not be fetched. Configuration errors are not retried: they need a fix.
    const urlError = webhookUrlError(endpoint.url);
    if (urlError) {
      logger.warn('Skipping webhook with a disallowed URL', {
        webhookId: endpoint.id,
        message: urlError,
      });
      await deliveryFailure(delivery.id, attempts, urlError);
      recordWebhookDelivery(event.event, 'failure');
      continue;
    }

    if (!endpoint.secretEncrypted) {
      logger.warn('Skipping webhook with unencrypted legacy secret; run backfill', {
        webhookId: endpoint.id,
      });
      await deliveryFailure(delivery.id, attempts, 'Webhook secret is not encrypted');
      recordWebhookDelivery(event.event, 'failure');
      continue;
    }

    let secret: string;
    try {
      secret = decrypt(endpoint.secret);
    } catch (error) {
      logger.warn('Unable to decrypt webhook secret', {
        webhookId: endpoint.id,
        message: (error as Error).message,
      });
      await deliveryFailure(delivery.id, attempts, 'Unable to decrypt webhook secret');
      recordWebhookDelivery(event.event, 'failure');
      continue;
    }

    let responseStatus: number | null = null;
    let responseBody: string | null = null;

    try {
      const response = await send(endpoint.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-taskflow-event': event.event,
          'x-taskflow-delivery': delivery.id,
          'x-taskflow-timestamp': timestamp,
          'x-taskflow-signature': `sha256=${signWebhookPayload(secret, timestamp, body)}`,
        },
        body,
        timeoutMs: config.webhooks.timeoutMs,
      });

      responseStatus = response.statusCode;
      responseBody = response.body.slice(0, MAX_DELIVERY_BODY);
      if (responseStatus < 200 || responseStatus >= 300) {
        throw new Error(`Webhook responded ${responseStatus}`);
      }

      await repository.updateDelivery(delivery.id, {
        status: 'SUCCESS',
        responseStatus,
        responseBody,
        attempts,
        lastError: null,
        deliveredAt: new Date(),
      });
      recordWebhookDelivery(event.event, 'success');
    } catch (error) {
      const message = (error as Error).message;
      failures.push(error as Error);
      await deliveryFailure(delivery.id, attempts, message, {
        statusCode: responseStatus,
        body: responseBody,
      });
      recordWebhookDelivery(event.event, 'failure');
    }
  }

  if (failures.length > 0) {
    await repository.setOutboxError(event.id, failures[0].message);
    throw new Error(`${failures.length} webhook delivery attempt(s) failed`);
  }

  await repository.markOutboxProcessed(event.id);
};

/** Claim aged unprocessed outbox rows and dispatch them (queue-loss recovery). */
export const sweepOutbox = async (
  now: Date = new Date(),
  lookbackMs = 60_000,
  deps?: DispatchOptions['deps'],
): Promise<number> => {
  const claimed = await repository.claimPendingOutbox({
    olderThan: new Date(now.getTime() - lookbackMs),
    maxAttempts: config.webhooks.maxAttempts,
    limit: 20,
  });

  for (const event of claimed) {
    try {
      await dispatchOutboxEvent(event.id, { claimed: true, deps });
    } catch (error) {
      logger.warn('Webhook outbox dispatch failed during sweep', {
        outboxEventId: event.id,
        message: (error as Error).message,
      });
    }
  }

  return claimed.length;
};

export const processWebhookJob = async (job: Job): Promise<void> =>
  runInJobContext(job, QUEUE_NAMES.webhooks, async () => {
    if (job.name === 'outbox.sweep') {
      await sweepOutbox();
      return;
    }

    if (job.name !== 'outbox.dispatch') {
      logger.warn('Unknown webhook job', { name: job.name });
      return;
    }

    const data = job.data as WebhookDispatchJob;
    await dispatchOutboxEvent(data.outboxEventId);
  });

export const createWebhookWorker = (): Worker =>
  new Worker(QUEUE_NAMES.webhooks, processWebhookJob, {
    connection: createBullConnection(),
    concurrency: config.queue.concurrency,
  });
