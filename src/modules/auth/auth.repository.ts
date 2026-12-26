import { prisma } from '../../lib/prisma';
import { Prisma, RefreshToken } from '@prisma/client';

type DbClient = Prisma.TransactionClient | typeof prisma;

export const createRefreshToken = async (data: {
  tokenHash: string;
  familyId: string;
  userId: string;
  expiresAt: Date;
}): Promise<RefreshToken> => {
  return prisma.refreshToken.create({ data });
};

export const findByHash = async (tokenHash: string): Promise<RefreshToken | null> => {
  return prisma.refreshToken.findUnique({ where: { tokenHash } });
};

/**
 * Revoke a token only if it is still active. Returns the number of rows
 * changed so callers can detect a concurrent rotation (0 means another
 * request already rotated/revoked it).
 */
export const revokeIfActive = async (id: string, replacedBy?: string): Promise<number> => {
  const result = await prisma.refreshToken.updateMany({
    where: { id, revokedAt: null },
    data: { revokedAt: new Date(), replacedBy: replacedBy ?? null },
  });
  return result.count;
};

/**
 * Revoke the whole token family. Triggered when a revoked token is presented
 * again, which indicates the token was replayed (stolen or reused).
 */
export const revokeFamily = async (familyId: string): Promise<number> => {
  const result = await prisma.refreshToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return result.count;
};

/** Revoke every refresh token for a user (change-password). */
export const revokeAllForUser = async (
  userId: string,
  db: DbClient = prisma,
): Promise<number> => {
  const result = await db.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return result.count;
};

/** Best-effort cleanup; expired rows no longer authenticate anything. */
export const deleteExpiredForUser = async (userId: string): Promise<number> => {
  const result = await prisma.refreshToken.deleteMany({
    where: { userId, expiresAt: { lt: new Date() } },
  });
  return result.count;
};

/** Maintenance cleanup: drop expired rows older than the retention window. */
export const deleteExpired = async (cutoff: Date): Promise<number> => {
  const result = await prisma.refreshToken.deleteMany({
    where: { expiresAt: { lt: cutoff } },
  });
  return result.count;
};
