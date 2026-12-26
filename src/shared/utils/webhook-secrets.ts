import { config } from '../../config/env';
import { decryptSecret, encryptSecret } from './crypto';

// Development/test fallback: production config validation guarantees
// WEBHOOK_ENCRYPTION_KEY is set, while laptops/CI can run without one.
const DEV_FALLBACK_KEY = Buffer.alloc(32, 0x5a).toString('base64');

export const webhookEncryptionKey = (): string => {
  if (config.webhooks.encryptionKey) return config.webhooks.encryptionKey;
  if (config.env === 'production') {
    throw new Error('WEBHOOK_ENCRYPTION_KEY is required in production');
  }
  return DEV_FALLBACK_KEY;
};

export const encryptWebhookSecret = (plaintext: string): string =>
  encryptSecret(plaintext, webhookEncryptionKey());

export const decryptWebhookSecret = (envelope: string): string =>
  decryptSecret(envelope, webhookEncryptionKey());
