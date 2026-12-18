import { Prisma, ActivityLog } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { getContext } from '../../shared/observability/context';
import { RecordActivityInput } from './activity.types';

type DbClient = Prisma.TransactionClient | typeof prisma;

/**
 * Append-only audit repository.
 *
 * There are deliberately no update/delete methods: activity logs are
 * immutable. Every write accepts a transaction client so it composes with
 * the mutation it documents (same $transaction => atomic).
 */
export const record = async (db: DbClient, input: RecordActivityInput): Promise<ActivityLog> => {
  return db.activityLog.create({
    data: {
      organizationId: input.organizationId,
      actorId: input.actorId,
      entityType: input.entityType,
      entityId: input.entityId,
      action: input.action,
      metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
      requestId: getContext()?.requestId ?? null,
    },
  });
};

export const listByOrganization = async (
  organizationId: string,
  params: {
    skip?: number;
    take?: number;
    entityType?: string;
    entityId?: string;
    sort?: string;
    order?: 'asc' | 'desc';
  },
) => {
  const where: Prisma.ActivityLogWhereInput = { organizationId };
  if (params.entityType) where.entityType = params.entityType;
  if (params.entityId) where.entityId = params.entityId;

  const orderBy: Prisma.ActivityLogOrderByWithRelationInput =
    params.sort === 'createdAt'
      ? { createdAt: params.order ?? 'desc' }
      : { createdAt: 'desc' };

  const [activity, total] = await Promise.all([
    prisma.activityLog.findMany({
      where,
      skip: params.skip || 0,
      take: params.take || 20,
      orderBy,
      include: {
        actor: { select: { id: true, name: true, email: true } },
      },
    }),
    prisma.activityLog.count({ where }),
  ]);

  return { activity, total };
};
