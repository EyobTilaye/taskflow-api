import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';

export const findByUserAndKey = async (userId: string, key: string) => {
  return prisma.idempotencyKey.findUnique({
    where: { userId_key: { userId, key } },
  });
};

export const remove = async (id: string): Promise<void> => {
  await prisma.idempotencyKey.delete({ where: { id } });
};

export const save = async (data: {
  key: string;
  userId: string;
  method: string;
  path: string;
  requestHash: string;
  statusCode: number;
  responseBody: Prisma.InputJsonValue;
  expiresAt: Date;
}) => {
  return prisma.idempotencyKey.create({ data });
};

/** Maintenance cleanup: drop idempotency rows past expiry + retention. */
export const deleteExpired = async (cutoff: Date): Promise<number> => {
  const result = await prisma.idempotencyKey.deleteMany({
    where: { expiresAt: { lt: cutoff } },
  });
  return result.count;
};
