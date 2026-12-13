/**
 * Webhook destinations come from tenants, so they are an SSRF vector: an
 * endpoint URL may target loopback, private networks, link-local metadata
 * services, or use a non-HTTP scheme. Only public `http(s)` origins are
 * deliverable.
 *
 * DNS names are checked syntactically here; a name can still resolve to a
 * private address (DNS rebinding), which is why the worker re-checks the URL
 * before every attempt as defense in depth.
 */
const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
]);

const parseIpv4 = (host: string): number[] | null => {
  const parts = host.split('.');
  if (parts.length !== 4) return null;

  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return null;
  return octets;
};

const isBlockedIpv4 = ([first, second, third]: number[]): boolean =>
  first === 0 ||
  first === 10 ||
  first === 127 ||
  (first === 100 && second >= 64 && second <= 127) ||
  (first === 169 && second === 254) ||
  (first === 172 && second >= 16 && second <= 31) ||
  (first === 192 && second === 168) ||
  (first === 192 && second === 0 && third === 0) ||
  (first === 198 && (second === 18 || second === 19)) ||
  first >= 224;

const isBlockedIpv6 = (host: string): boolean => {
  const value = host.toLowerCase();

  if (value === '::' || value === '::1') return true;

  // fe80::/10 link-local
  if (/^fe[89ab]/.test(value)) return true;

  // fc00::/7 unique local
  if (/^f[cd]/.test(value)) return true;

  // ff00::/8 multicast
  if (value.startsWith('ff')) return true;

  // IPv4-mapped and compatible forms (::ffff:7f00:1, ::ffff:127.0.0.1).
  if (value.startsWith('::ffff:')) return true;

  return false;
};

const isIpv6Hostname = (host: string): boolean => host.includes(':');

const normalizeHostname = (hostname: string): string => hostname.replace(/^\[|\]$/g, '');

const isBlockedHostname = (hostname: string): boolean => {
  if (BLOCKED_HOSTNAMES.has(hostname)) return true;

  if (
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.home.arpa')
  ) {
    return true;
  }

  return false;
};

const isBlockedAddress = (host: string): boolean => {
  if (isIpv6Hostname(host)) return isBlockedIpv6(host);

  const octets = parseIpv4(host);
  return octets ? isBlockedIpv4(octets) : false;
};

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

  const hostname = normalizeHostname(url.hostname.toLowerCase());

  if (!hostname || isBlockedHostname(hostname) || isBlockedAddress(hostname)) {
    return 'Webhook URL must point at a public host';
  }

  return null;
};

export const isDeliverableWebhookUrl = (value: string): boolean => webhookUrlError(value) === null;
