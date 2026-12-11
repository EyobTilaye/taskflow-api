import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Webhook signatures cover both the timestamp and the raw body, so a captured
 * payload cannot be replayed under a different timestamp. The header value is
 * `sha256=${signWebhookPayload(secret, timestamp, body)}`.
 */
export const signWebhookPayload = (secret: string, timestamp: string, body: string): string =>
  createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

export const verifyWebhookSignature = (
  secret: string,
  timestamp: string,
  body: string,
  signature: string,
): boolean => {
  const expected = Buffer.from(signWebhookPayload(secret, timestamp, body), 'hex');
  const received = Buffer.from(signature, 'hex');
  return expected.length === received.length && timingSafeEqual(expected, received);
};
