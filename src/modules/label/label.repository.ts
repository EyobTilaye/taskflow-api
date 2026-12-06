import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';

type DbClient = Prisma.TransactionClient | typeof prisma;

/**
 * Label lookups used by the tenant resolver and the label service.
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

export const findById = async (id: string, db: DbClient = prisma) =>
  db.label.findFirst({ where: { id, deletedAt: null } });

export const create = async (
  db: DbClient,
  data: { organizationId: string; name: string; color: string },
) => db.label.create({ data });

/**
 * Live labels of one organization with optional name search and pagination.
 * Soft-deleted labels are never listed.
 */
export const findByOrganization = async (
  organizationId: string,
  params: {
    skip?: number;
    take?: number;
    search?: string;
    sort?: string;
    order?: 'asc' | 'desc';
  },
) => {
  const where: Prisma.LabelWhereInput = {
    organizationId,
    deletedAt: null,
  };

  if (params.search) {
    where.name = { contains: params.search, mode: 'insensitive' };
  }

  const direction = params.order ?? 'desc';
  const orderBy: Prisma.LabelOrderByWithRelationInput =
    params.sort === 'name'
      ? { name: direction }
      : params.sort === 'updatedAt'
        ? { updatedAt: direction }
        : params.sort === 'color'
          ? { color: direction }
          : { createdAt: direction };

  const [labels, total] = await Promise.all([
    prisma.label.findMany({
      where,
      skip: params.skip ?? 0,
      take: params.take ?? 20,
      orderBy,
    }),
    prisma.label.count({ where }),
  ]);

  return { labels, total };
};

/**
 * Case-insensitive duplicate check among live labels. `excludeId` lets an
 * update ignore the row being changed.
 */
export const findByName = async (organizationId: string, name: string, excludeId?: string) =>
  prisma.label.findFirst({
    where: {
      organizationId,
      deletedAt: null,
      name: { equals: name, mode: 'insensitive' },
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true },
  });

export const update = async (
  db: DbClient,
  id: string,
  organizationId: string,
  data: { name?: string; color?: string },
) =>
  db.label.updateMany({
    where: { id, organizationId, deletedAt: null },
    data,
  });

export const softDelete = async (db: DbClient, id: string, organizationId: string) =>
  db.label.updateMany({
    where: { id, organizationId, deletedAt: null },
    data: { deletedAt: new Date() },
  });
