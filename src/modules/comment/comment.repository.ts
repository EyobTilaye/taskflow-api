import { prisma } from '../../lib/prisma';

/**
 * Comment lookups used by the tenant resolver and the comment service.
 *
 * `findByIdWithTask` walks comment -> task -> project -> organization so a
 * non-member can be rejected with the same 404 as an unknown comment.
 */
export const findByIdWithTask = async (id: string) =>
  prisma.comment.findFirst({
    where: { id, deletedAt: null },
    include: {
      task: {
        select: {
          id: true,
          projectId: true,
          deletedAt: true,
          project: {
            select: { id: true, organizationId: true, deletedAt: true },
          },
        },
      },
    },
  });

export const findById = async (id: string) =>
  prisma.comment.findFirst({ where: { id, deletedAt: null } });
