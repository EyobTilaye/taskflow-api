// src/lib/prisma.ts

import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool, type PoolConfig } from 'pg';
import { config } from '../config/env';
import { logger } from '../shared/utils/logger/logger';

const poolSsl = (): PoolConfig['ssl'] => {
  switch (config.database.sslMode) {
    case 'disable':
      return false;
    case 'require':
      return { rejectUnauthorized: false };
    case 'verify-full':
      return { rejectUnauthorized: true };
    default:
      // Defer to `sslmode` in DATABASE_URL when no explicit override is set.
      return undefined;
  }
};

// Create a bounded connection pool with a statement timeout.
const pool = new Pool({
  connectionString: config.database.url,
  max: config.database.poolMax,
  statement_timeout: config.database.statementTimeoutMs,
  ...(poolSsl() === undefined ? {} : { ssl: poolSsl() }),
});

// Create a Prisma adapter using the pool
const adapter = new PrismaPg(pool);

// Create PrismaClient with the adapter
export const prisma = new PrismaClient({
  adapter,
  log: config.env === 'development' ? ['query', 'info', 'warn', 'error'] : ['error'],
});

// Shutdown is handled once in src/server.ts (SIGTERM/SIGINT).
// Do not call pool.end() here: the adapter owns the pool lifecycle.

prisma.$on('error', (error) => {
  logger.error('Prisma error:', error);
});
