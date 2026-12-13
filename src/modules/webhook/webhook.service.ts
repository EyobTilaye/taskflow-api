import { randomBytes } from 'node:crypto';
import { prisma } from '../../lib/prisma';
import * as activityRepository from '../activity/activity.repository';
import type { RecordActivityInput } from '../activity/activity.types';
import type { CreateWebhookDto, UpdateWebhookDto } from './webhook.dto';
import type {
  WebhookEndpoint,
  WebhookEndpointResponse,
  WebhookEndpointWithSecret,
  WebhookListParams,
  WebhookSecretResponse,
} from './webhook.type';
import * as webhookRepository from './webhook.repository';
import { NotFoundError } from '../../shared/types/errors';
import { PaginatedResponse } from '../../shared/types';
import { buildPaginatedResponse } from '../../shared/utils/pagination';
import { logger } from '../../shared/utils/logger/logger';

// The audit input union predates the webhook entity while the activity table
// stores a free-form string. Widen locally rather than edit another module.
const WEBHOOK_ENTITY_TYPE = 'webhook' as unknown as RecordActivityInput['entityType'];

const NOT_FOUND = 'Webhook endpoint';

const toWebhookResponse = (endpoint: WebhookEndpoint): WebhookEndpointResponse => {
  const { secret: _secret, deletedAt: _deletedAt, ...rest } = endpoint;
  return rest;
};

export const createWebhookEndpoint = async (
  organizationId: string,
  actorId: string,
  data: CreateWebhookDto,
): Promise<WebhookEndpointWithSecret> => {
  // Secrets are shown exactly once: on create and on rotation.
  const secret = randomBytes(32).toString('hex');

  const endpoint = await prisma.$transaction(async (tx) => {
    const created = await webhookRepository.create(tx, {
      organizationId,
      url: data.url,
      secret,
      events: data.events,
      active: data.active ?? true,
    });

    await activityRepository.record(tx, {
      organizationId,
      actorId,
      entityType: WEBHOOK_ENTITY_TYPE,
      entityId: created.id,
      action: 'webhook.created',
      metadata: { url: created.url, events: created.events },
    });

    return created;
  });

  logger.info(`Webhook endpoint created: ${endpoint.id}`, {
    webhookId: endpoint.id,
    organizationId,
    actorId,
  });
  return { ...toWebhookResponse(endpoint), secret };
};

export const listWebhookEndpoints = async (
  organizationId: string,
  params: WebhookListParams,
): Promise<PaginatedResponse<WebhookEndpointResponse>> => {
  const page = params.page || 1;
  const limit = Math.min(params.limit || 20, 100);
  const skip = (page - 1) * limit;

  const { endpoints, total } = await webhookRepository.findByOrganization(organizationId, {
    skip,
    take: limit,
  });

  return buildPaginatedResponse(endpoints.map(toWebhookResponse), total, page, limit);
};

export const updateWebhookEndpoint = async (
  id: string,
  organizationId: string,
  actorId: string,
  data: UpdateWebhookDto,
): Promise<WebhookEndpointResponse> => {
  const existing = await webhookRepository.findByIdInOrganization(id, organizationId);
  if (!existing) {
    throw new NotFoundError(NOT_FOUND);
  }

  const patch: { url?: string; events?: string[]; active?: boolean } = {};
  if (data.url !== undefined) patch.url = data.url;
  if (data.events !== undefined) patch.events = data.events;
  if (data.active !== undefined) patch.active = data.active;

  const updated = await prisma.$transaction(async (tx) => {
    const row = await webhookRepository.update(tx, id, patch);

    await activityRepository.record(tx, {
      organizationId,
      actorId,
      entityType: WEBHOOK_ENTITY_TYPE,
      entityId: id,
      action: 'webhook.updated',
      metadata: { changes: Object.keys(patch) },
    });

    return row;
  });

  logger.info(`Webhook endpoint updated: ${id}`, {
    webhookId: id,
    organizationId,
    actorId,
    changes: Object.keys(patch),
  });
  return toWebhookResponse(updated);
};

export const deleteWebhookEndpoint = async (
  id: string,
  organizationId: string,
  actorId: string,
): Promise<void> => {
  const existing = await webhookRepository.findByIdInOrganization(id, organizationId);
  if (!existing) {
    throw new NotFoundError(NOT_FOUND);
  }

  await prisma.$transaction(async (tx) => {
    await webhookRepository.softDelete(tx, id);

    await activityRepository.record(tx, {
      organizationId,
      actorId,
      entityType: WEBHOOK_ENTITY_TYPE,
      entityId: id,
      action: 'webhook.deleted',
      metadata: { url: existing.url },
    });
  });

  logger.info(`Webhook endpoint deleted: ${id}`, { webhookId: id, organizationId, actorId });
};

export const rotateWebhookSecret = async (
  id: string,
  organizationId: string,
  actorId: string,
): Promise<WebhookSecretResponse> => {
  const existing = await webhookRepository.findByIdInOrganization(id, organizationId);
  if (!existing) {
    throw new NotFoundError(NOT_FOUND);
  }

  const secret = randomBytes(32).toString('hex');

  await prisma.$transaction(async (tx) => {
    await webhookRepository.update(tx, id, { secret });

    await activityRepository.record(tx, {
      organizationId,
      actorId,
      entityType: WEBHOOK_ENTITY_TYPE,
      entityId: id,
      action: 'webhook.secret_rotated',
      metadata: {},
    });
  });

  logger.info(`Webhook secret rotated: ${id}`, { webhookId: id, organizationId, actorId });
  return { id, secret };
};
