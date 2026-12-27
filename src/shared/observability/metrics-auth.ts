import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Constant-time bearer-token comparison for `/metrics`. Both values are
 * hashed first so differing lengths never short-circuit timingSafeEqual.
 */
export const isMetricsAuthorized = (
  authorization: string | undefined,
  token: string | undefined,
): boolean => {
  if (!authorization || !token) return false;
  const prefix = 'Bearer ';
  if (!authorization.startsWith(prefix)) return false;
  const provided = authorization.slice(prefix.length);
  if (!provided) return false;

  const providedDigest = createHash('sha256').update(provided).digest();
  const expectedDigest = createHash('sha256').update(token).digest();
  return timingSafeEqual(providedDigest, expectedDigest);
};
