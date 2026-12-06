import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';

type DbClient = Prisma.TransactionClient | typeof prisma;

const commentInclude = {
  author: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
} satisfies Prisma.CommentInclude;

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

export const create = async (
  db: DbClient,
  data: { taskId: string; authorId: string; content: string },
) =>
  db.comment.create({
    data,
    include: commentInclude,
  });

export const findByTask = async (
  taskId: string,
  params: { skip?: number; take?: number; sort?: string; order?: 'asc' | 'desc' },
) => {
  const where: Prisma.CommentWhereInput = {
    taskId,
    deletedAt: null,
  };

  const orderBy: Prisma.CommentOrderByWithRelationInput =
    params.sort === 'createdAt'
      ? { createdAt: params.order ?? 'desc' }
      : { createdAt: 'desc' };

  const [comments, total] = await Promise.all([
    prisma.comment.findMany({
      where,
      skip: params.skip ?? 0,
      take: params.take ?? 20,
      orderBy,
      include: commentInclude,
    }),
    prisma.comment.count({ where }),
  ]);

  return { comments, total };
};

export const update = async (db: DbClient, id: string, content: string) =>
  db.comment.updateMany({
    where: { id, deletedAt: null },
    data: { content },
  });

export const softDelete = async (db: DbClient, id: string) =>
  db.comment.updateMany({
    where: { id, deletedAt: null },
    data: { deletedAt: new Date() },
  });
