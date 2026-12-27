import { AuthToken, AuthTokenType, Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';

type DbClient = Prisma.TransactionClient | typeof prisma;

export const create = async (
  db: DbClient,
  data: {
    userId: string;
    type: AuthTokenType;
    tokenHash: string;
    expiresAt: Date;
  },
): Promise<AuthToken> => db.authToken.create({ data });

/**
 * Invalidate every outstanding token of a type before issuing a new one, so a
 * resend/forgot-password request leaves only the newest link usable.
 */
export const invalidateActive = async (
  db: DbClient,
  userId: string,
  type: AuthTokenType,
): Promise<number> => {
  const result = await db.authToken.updateMany({
    where: { userId, type, usedAt: null },
    data: { usedAt: new Date() },
  });
  return result.count;
};

/**
 * Single-use consume. Conditional updateMany makes concurrent consumers race
 * on the same row: exactly one gets count === 1.
 */
export const consume = async (
  db: DbClient,
  tokenHash: string,
  type: AuthTokenType,
  now: Date,
): Promise<AuthToken | null> => {
  const result = await db.authToken.updateMany({
    where: {
      tokenHash,
      type,
      usedAt: null,
      expiresAt: { gt: now },
    },
    data: { usedAt: now },
  });
  if (result.count === 0) return null;
  return db.authToken.findUnique({ where: { tokenHash } });
};

export const deleteExpired = async (now: Date): Promise<number> => {
  const result = await prisma.authToken.deleteMany({
    where: { expiresAt: { lt: now } },
  });
  return result.count;
};
