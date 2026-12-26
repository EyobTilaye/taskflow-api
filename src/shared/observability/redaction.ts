const SENSITIVE_KEYS = new Set([
  'password',
  'token',
  'authorization',
  'tokenhash',
  'refreshtoken',
  'accesstoken',
  'secret',
  'webhooksecret',
  'cookie',
  'cookies',
  'set-cookie',
  'x-api-key',
  'apikey',
  'api_key',
  'dsn',
  'signature',
  'encryptionkey',
  'encryption_key',
  'privatekey',
  'private_key',
  'signingkey',
  'signing_key',
]);

export const REDACTED = '[REDACTED]';

export const isSensitiveKey = (key: string): boolean => {
  const normalized = key.toLowerCase();
  return (
    SENSITIVE_KEYS.has(normalized) ||
    normalized.includes('password') ||
    normalized.includes('secret') ||
    normalized.endsWith('token') ||
    normalized.endsWith('tokenhash') ||
    normalized.endsWith('api_key') ||
    normalized.endsWith('apikey') ||
    normalized.endsWith('signature') ||
    normalized.endsWith('secret')
  );
};

const redactValue = (value: unknown, seen: WeakSet<object>): unknown => {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date || Buffer.isBuffer(value) || value instanceof Error) return value;
  if (seen.has(value)) return '[Circular]';

  seen.add(value);

  const result = Array.isArray(value)
    ? value.map((item) => redactValue(item, seen))
    : Object.fromEntries(
        Object.entries(value).map(([key, nested]) => [
          key,
          isSensitiveKey(key) ? REDACTED : redactValue(nested, seen),
        ]),
      );

  seen.delete(value);
  return result;
};

/**
 * Recursively removes secrets from a log/Sentry payload, including nested
 * metadata objects and arrays. Keys are matched case-insensitively.
 */
export const redactSensitiveValue = <T = unknown>(value: unknown): T =>
  redactValue(value, new WeakSet()) as T;
