import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';

type DbClient = Prisma.TransactionClient | typeof prisma;

export const create = async (
  db: DbClient,
  data: {
    organizationId: string;
    url: string;
    secret: string;
    events: string[];
    active?: boolean;
  },
) => db.webhookEndpoint.create({ data });

/**
 * Live endpoints of one organization. Soft-deleted endpoints are never listed.
 */
export const findByOrganization = async (
  organizationId: string,
  params: { skip?: number; take?: number },
) => {
  const where: Prisma.WebhookEndpointWhereInput = {
    organizationId,
    deletedAt: null,
  };

  const [endpoints, total] = await Promise.all([
    prisma.webhookEndpoint.findMany({
      where,
      skip: params.skip ?? 0,
      take: params.take ?? 20,
      orderBy: { createdAt: 'desc' },
    }),
    prisma.webhookEndpoint.count({ where }),
  ]);

  return { endpoints, total };
};

/**
 * Scoped lookup: a foreign id and an unknown id both return null so callers can
 * respond with the same 404 and never confirm another tenant's endpoint exists.
 */
export const findByIdInOrganization = async (id: string, organizationId: string) =>
  prisma.webhookEndpoint.findFirst({
    where: { id, organizationId, deletedAt: null },
  });

export const update = async (
  db: DbClient,
  id: string,
  data: { url?: string; events?: string[]; active?: boolean; secret?: string },
) => db.webhookEndpoint.update({ where: { id }, data });

export const softDelete = async (db: DbClient, id: string) =>
  db.webhookEndpoint.update({ where: { id }, data: { deletedAt: new Date() } });

export const findActiveByOrganizationAndEvent = async (organizationId: string, event: string) =>
  prisma.webhookEndpoint.findMany({
    where: {
      organizationId,
      active: true,
      deletedAt: null,
      events: { has: event },
    },
  });

export const createDelivery = async (data: {
  endpointId: string;
  event: string;
  payload: Prisma.InputJsonValue;
}) => prisma.webhookDelivery.create({ data });

export const updateDelivery = async (
  id: string,
  data: {
    status?: string;
    responseStatus?: number | null;
    responseBody?: string | null;
    attempts?: number;
    lastError?: string | null;
    deliveredAt?: Date | null;
  },
) => prisma.webhookDelivery.update({ where: { id }, data });

/** Maintenance cleanup: drop delivery history past the retention window. */
export const deleteDeliveriesBefore = async (cutoff: Date): Promise<number> => {
  const result = await prisma.webhookDelivery.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });
  return result.count;
};
