import { Prisma, WebhookDelivery, WebhookEndpoint } from '@prisma/client';
import { prisma } from '../../lib/prisma';

type DbClient = Prisma.TransactionClient | typeof prisma;

export const create = async (
  db: DbClient,
  data: {
    organizationId: string;
    url: string;
    secret: string;
    secretEncrypted: boolean;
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
  data: {
    url?: string;
    events?: string[];
    active?: boolean;
    secret?: string;
    secretEncrypted?: boolean;
  },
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
  outboxEventId?: string | null;
  event: string;
  payload: Prisma.InputJsonValue;
}) => prisma.webhookDelivery.create({ data });

/**
 * One delivery row per (endpoint, outbox event). Reusing the row preserves the
 * `x-taskflow-delivery` id across BullMQ retries and sweeper replays.
 */
export const findOrCreateDelivery = async (data: {
  endpointId: string;
  outboxEventId: string;
  event: string;
  payload: Prisma.InputJsonValue;
}): Promise<WebhookDelivery> => {
  const existing = await prisma.webhookDelivery.findUnique({
    where: {
      endpointId_outboxEventId: {
        endpointId: data.endpointId,
        outboxEventId: data.outboxEventId,
      },
    },
  });
  if (existing) return existing;

  try {
    return await prisma.webhookDelivery.create({ data });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const raced = await prisma.webhookDelivery.findUnique({
        where: {
          endpointId_outboxEventId: {
            endpointId: data.endpointId,
            outboxEventId: data.outboxEventId,
          },
        },
      });
      if (raced) return raced;
    }
    throw error;
  }
};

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

export const findDeliveriesByEndpoint = async (
  endpointId: string,
  params: {
    skip?: number;
    take?: number;
    status?: string;
    event?: string;
  },
) => {
  const where: Prisma.WebhookDeliveryWhereInput = { endpointId };
  if (params.status) where.status = params.status;
  if (params.event) where.event = params.event;

  const [deliveries, total] = await Promise.all([
    prisma.webhookDelivery.findMany({
      where,
      skip: params.skip ?? 0,
      take: params.take ?? 20,
      orderBy: { createdAt: 'desc' },
    }),
    prisma.webhookDelivery.count({ where }),
  ]);

  return { deliveries, total };
};

/** Maintenance cleanup: drop delivery history past the retention window. */
export const deleteDeliveriesBefore = async (cutoff: Date): Promise<number> => {
  const result = await prisma.webhookDelivery.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });
  return result.count;
};

export const createOutboxEvent = async (
  db: DbClient,
  data: {
    organizationId: string;
    event: string;
    payload: Prisma.InputJsonValue;
  },
) => db.outboxEvent.create({ data });

export const findOutboxEventById = async (id: string) =>
  prisma.outboxEvent.findUnique({ where: { id } });

/** Claim one event for a direct dispatch; returns false if already processed. */
export const incrementOutboxAttempt = async (id: string): Promise<boolean> => {
  const result = await prisma.outboxEvent.updateMany({
    where: { id, processedAt: null },
    data: { attempts: { increment: 1 } },
  });
  return result.count > 0;
};

export const setOutboxError = async (id: string, message: string): Promise<void> => {
  await prisma.outboxEvent.updateMany({
    where: { id, processedAt: null },
    data: { lastError: message.slice(0, 500) },
  });
};

export const markOutboxProcessed = async (id: string): Promise<void> => {
  await prisma.outboxEvent.updateMany({
    where: { id, processedAt: null },
    data: { processedAt: new Date(), lastError: null },
  });
};

/**
 * Sweeper claim: atomically increment attempts for a batch of unprocessed rows
 * using FOR UPDATE SKIP LOCKED so concurrent workers never claim the same row.
 */
export const claimPendingOutbox = async (params: {
  olderThan: Date;
  maxAttempts: number;
  limit: number;
}): Promise<
  Array<{
    id: string;
    organizationId: string;
    event: string;
    payload: Prisma.JsonValue;
    attempts: number;
    lastError: string | null;
    createdAt: Date;
    processedAt: Date | null;
  }>
> =>
  prisma.$queryRaw`
    UPDATE "outbox_events"
    SET "attempts" = "attempts" + 1
    WHERE "id" IN (
      SELECT "id"
      FROM "outbox_events"
      WHERE "processedAt" IS NULL
        AND "attempts" < ${params.maxAttempts}
        AND "createdAt" <= ${params.olderThan}
      ORDER BY "createdAt" ASC
      LIMIT ${params.limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id", "organizationId", "event", "payload", "attempts", "lastError", "createdAt", "processedAt"
  `;

export type WebhookEndpointRow = WebhookEndpoint;
