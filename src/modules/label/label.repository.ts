import { prisma } from '../../lib/prisma';

/**
 * Label lookups used by the tenant resolver.
 *
 * `findByIdWithOrg` walks label -> organization so a non-member can be rejected
 * with the same 404 as an unknown or soft-deleted label.
 */
export const findByIdWithOrg = async (id: string) =>
  prisma.label.findFirst({
    where: { id, deletedAt: null },
    include: {
      organization: {
        select: { id: true, deletedAt: true },
      },
    },
  });
