import { isPrivateOrReservedIp } from './ssrf';

/**
 * Webhook destinations come from tenants, so they are an SSRF vector: an
 * endpoint URL may target loopback, private networks, link-local metadata
 * services, or use a non-HTTP scheme. Only public `http(s)` origins on port 80
 * or 443 are deliverable.
 *
 * Hostnames are also resolved and pinned by the sender before each request
 * (`ssrf-safe-http.ts`) so DNS rebinding cannot bypass this syntactic check.
 */
const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
]);

const normalizeHostname = (hostname: string): string => hostname.replace(/^\[|\]$/g, '');

const isBlockedHostname = (hostname: string): boolean =>
  BLOCKED_HOSTNAMES.has(hostname) ||
  hostname.endsWith('.localhost') ||
  hostname.endsWith('.local') ||
  hostname.endsWith('.internal') ||
  hostname.endsWith('.home.arpa');

/** Returns a human-readable reason when a webhook URL is not deliverable. */
export const webhookUrlError = (value: string): string | null => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'Webhook URL must be an absolute URL';
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return 'Webhook URL must use http or https';
  }

  if (url.port !== '' && url.port !== '80' && url.port !== '443') {
    return 'Webhook URL must use port 80 or 443';
  }

  const hostname = normalizeHostname(url.hostname.toLowerCase());

  if (!hostname || isBlockedHostname(hostname) || isPrivateOrReservedIp(hostname)) {
    return 'Webhook URL must point at a public host';
  }

  return null;
};

export const isDeliverableWebhookUrl = (value: string): boolean => webhookUrlError(value) === null;
