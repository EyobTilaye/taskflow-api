/**
 * Vitest setup — runs before any test file module is imported.
 *
 * Forces every test onto a separate database. This matters because
 * src/lib/prisma.ts reads process.env.DATABASE_URL at import time and
 * src/config/env.ts calls dotenv.config() (which never overrides an
 * already-set variable), so setting it here is sufficient and safe.
 *
 * The test database is `taskflow_test` (derived from DATABASE_URL), or the
 * explicit TEST_DATABASE_URL if provided. Create/migrate it once with:
 *
 *   psql "$DATABASE_URL_NO_QUERY" -c 'CREATE DATABASE taskflow_test;'
 *   DATABASE_URL=<same url with taskflow_test> npx prisma migrate deploy
 */
import 'dotenv/config';

process.env.NODE_ENV = 'test';

const deriveTestUrl = (url: string): string => {
  const [base, query] = url.split('?');
  const idx = base.lastIndexOf('/');
  if (idx < 0) throw new Error(`Cannot parse DATABASE_URL: ${url}`);
  if (base.slice(idx + 1) === 'taskflow_test') return url;
  return `${base.slice(0, idx)}/taskflow_test${query ? `?${query}` : ''}`;
};

if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
} else if (process.env.DATABASE_URL) {
  process.env.DATABASE_URL = deriveTestUrl(process.env.DATABASE_URL);
} else {
  throw new Error('DATABASE_URL is not set; cannot derive the test database URL');
}

// Redis/queues are opt-in for tests: CI sets REDIS_URL; a laptop without
// Redis runs the API tests with cache/queue code disabled.
if (process.env.REDIS_URL) {
  process.env.REDIS_ENABLED ??= 'true';
  process.env.QUEUE_ENABLED ??= 'true';
} else {
  process.env.REDIS_ENABLED ??= 'false';
  process.env.QUEUE_ENABLED ??= 'false';
}
