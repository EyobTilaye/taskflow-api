import { config } from '../config/env';
import { getQueue, QUEUE_NAMES } from '../lib/queue';
import { logger } from '../shared/utils/logger/logger';
import * as authTokenRepository from '../modules/auth/auth-token.repository';
import * as authRepository from '../modules/auth/auth.repository';
import * as idempotencyRepository from '../shared/idempotency/idempotency.repository';
import * as webhookRepository from '../modules/webhook/webhook.repository';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface MaintenanceCleanupResult {
  authTokens: number;
  refreshTokens: number;
  idempotencyKeys: number;
  webhookDeliveries: number;
}

/**
 * Repeatable retention cleanup. Auth tokens are safe to drop once expired;
 * the other tables keep rows for their configured retention window after
 * expiry/creation so reversible debugging and delivery history remain visible.
 */
export const runMaintenanceCleanup = async (
  now: Date = new Date(),
): Promise<MaintenanceCleanupResult> => {
  const refreshCutoff = new Date(
    now.getTime() - config.retention.refreshTokenDays * DAY_MS,
  );
  const idempotencyCutoff = new Date(
    now.getTime() - config.retention.idempotencyDays * DAY_MS,
  );
  const webhookCutoff = new Date(
    now.getTime() - config.retention.webhookDeliveryDays * DAY_MS,
  );

  const [authTokens, refreshTokens, idempotencyKeys, webhookDeliveries] = await Promise.all([
    authTokenRepository.deleteExpired(now),
    authRepository.deleteExpired(refreshCutoff),
    idempotencyRepository.deleteExpired(idempotencyCutoff),
    webhookRepository.deleteDeliveriesBefore(webhookCutoff),
  ]);

  const result = { authTokens, refreshTokens, idempotencyKeys, webhookDeliveries };
  logger.info('Maintenance cleanup completed', result);
  return result;
};

/** Register the hourly repeatable cleanup job (idempotent repeat key). */
export const scheduleMaintenance = async (): Promise<void> => {
  if (!config.queue.enabled) return;
  try {
    await getQueue(QUEUE_NAMES.maintenance).upsertJobScheduler(
      'maintenance-cleanup',
      { pattern: '0 * * * *' },
      {
        name: 'cleanup',
        data: {},
        opts: { removeOnComplete: 20, removeOnFail: 20 },
      },
    );
  } catch (error) {
    logger.warn('Failed to schedule maintenance cleanup', {
      message: (error as Error).message,
    });
  }
};
