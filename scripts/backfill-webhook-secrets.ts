import { prisma } from '../src/lib/prisma';
import { encryptWebhookSecret } from '../src/shared/utils/webhook-secrets';
import { logger } from '../src/shared/utils/logger/logger';

/**
 * Idempotent migration helper: encrypt legacy plaintext webhook secrets using
 * WEBHOOK_ENCRYPTION_KEY and mark the row as encrypted. Run before rolling out
 * code that refuses plaintext (`secretEncrypted=false`) rows.
 */
const main = async (): Promise<void> => {
  const endpoints = await prisma.webhookEndpoint.findMany({
    where: { secretEncrypted: false },
    select: { id: true, secret: true },
  });

  let updated = 0;
  for (const endpoint of endpoints) {
    const encrypted = encryptWebhookSecret(endpoint.secret);
    const result = await prisma.webhookEndpoint.updateMany({
      where: { id: endpoint.id, secretEncrypted: false },
      data: { secret: encrypted, secretEncrypted: true },
    });
    updated += result.count;
  }

  logger.info('Webhook secret backfill complete', {
    candidates: endpoints.length,
    updated,
  });

  await prisma.$disconnect();
};

main().catch(async (error: unknown) => {
  logger.error('Webhook secret backfill failed', {
    message: error instanceof Error ? error.message : 'unknown error',
  });
  await prisma.$disconnect();
  process.exitCode = 1;
});
