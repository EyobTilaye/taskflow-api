import { prisma } from '../../lib/prisma';
import * as labelRepository from './label.repository';
import * as activityRepository from '../activity/activity.repository';
import type { RecordActivityInput } from '../activity/activity.types';
import type { CreateLabelDto, UpdateLabelDto } from './label.dto';
import type { Label, LabelListParams, LabelResponse } from './label.type';
import { ConflictError, NotFoundError } from '../../shared/types/errors';
import { PaginatedResponse } from '../../shared/types';
import { buildPaginatedResponse } from '../../shared/utils/pagination';
import { logger } from '../../shared/utils/logger/logger';

const DEFAULT_LABEL_COLOR = '#64748b';
const DUPLICATE_NAME_MESSAGE = 'A label with this name already exists in this organization';

// The audit input union predates the label entity while the activity table
// stores a free-form string. Widen locally rather than edit another module.
const LABEL_ENTITY_TYPE = 'label' as unknown as RecordActivityInput['entityType'];

const toLabelResponse = (label: Label): LabelResponse => {
  const { deletedAt: _deletedAt, ...rest } = label;
  return rest;
};

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002';

/**
 * The partial unique index on `(organizationId, lower(name))` is the final
 * guard against concurrent creates/renames. Turn that race into a 409 the same
 * way the pre-check does.
 */
const mapDuplicateName = async <T>(operation: () => Promise<T>): Promise<T> => {
  try {
    return await operation();
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError(DUPLICATE_NAME_MESSAGE);
    }
    throw error;
  }
};

export const createLabel = async (
  organizationId: string,
  actorId: string,
  data: CreateLabelDto,
): Promise<LabelResponse> => {
  const name = data.name.trim();

  if (await labelRepository.findByName(organizationId, name)) {
    throw new ConflictError(DUPLICATE_NAME_MESSAGE);
  }

  const label = await mapDuplicateName(() =>
    prisma.$transaction(async (tx) => {
      const created = await labelRepository.create(tx, {
        organizationId,
        name,
        color: data.color ?? DEFAULT_LABEL_COLOR,
      });

      await activityRepository.record(tx, {
        organizationId,
        actorId,
        entityType: LABEL_ENTITY_TYPE,
        entityId: created.id,
        action: 'label.created',
        metadata: { name: created.name, color: created.color },
      });

      return created;
    }),
  );

  logger.info(`Label created: ${label.id}`, { labelId: label.id, organizationId, actorId });
  return toLabelResponse(label);
};

export const listLabels = async (
  organizationId: string,
  params: LabelListParams,
): Promise<PaginatedResponse<LabelResponse>> => {
  const page = params.page || 1;
  const limit = Math.min(params.limit || 20, 100);
  const skip = (page - 1) * limit;

  const { labels, total } = await labelRepository.findByOrganization(organizationId, {
    skip,
    take: limit,
    search: params.search,
    sort: params.sort,
    order: params.order,
  });

  return buildPaginatedResponse(labels.map(toLabelResponse), total, page, limit);
};

export const updateLabel = async (
  labelId: string,
  organizationId: string,
  actorId: string,
  data: UpdateLabelDto,
): Promise<LabelResponse> => {
  const existing = await labelRepository.findById(labelId);
  if (!existing || existing.organizationId !== organizationId) {
    throw new NotFoundError('Label');
  }

  const name = data.name?.trim();
  const patch: { name?: string; color?: string } = {};
  if (name !== undefined) patch.name = name;
  if (data.color !== undefined) patch.color = data.color;

  if (patch.name !== undefined && patch.name !== existing.name) {
    if (await labelRepository.findByName(organizationId, patch.name, labelId)) {
      throw new ConflictError(DUPLICATE_NAME_MESSAGE);
    }
  }

  const updated = await mapDuplicateName(() =>
    prisma.$transaction(async (tx) => {
      const result = await labelRepository.update(tx, labelId, organizationId, patch);
      if (result.count === 0) {
        throw new NotFoundError('Label');
      }

      const row = await labelRepository.findById(labelId, tx);
      if (!row) {
        throw new NotFoundError('Label');
      }

      await activityRepository.record(tx, {
        organizationId,
        actorId,
        entityType: LABEL_ENTITY_TYPE,
        entityId: labelId,
        action: 'label.updated',
        metadata: { changes: Object.keys(patch) },
      });

      return row;
    }),
  );

  logger.info(`Label updated: ${labelId}`, {
    labelId,
    organizationId,
    actorId,
    changes: Object.keys(patch),
  });
  return toLabelResponse(updated);
};

export const deleteLabel = async (
  labelId: string,
  organizationId: string,
  actorId: string,
): Promise<void> => {
  const existing = await labelRepository.findById(labelId);
  if (!existing || existing.organizationId !== organizationId) {
    throw new NotFoundError('Label');
  }

  await prisma.$transaction(async (tx) => {
    const result = await labelRepository.softDelete(tx, labelId, organizationId);
    if (result.count === 0) {
      throw new NotFoundError('Label');
    }

    await activityRepository.record(tx, {
      organizationId,
      actorId,
      entityType: LABEL_ENTITY_TYPE,
      entityId: labelId,
      action: 'label.deleted',
      metadata: { name: existing.name },
    });
  });

  logger.info(`Label deleted: ${labelId}`, { labelId, organizationId, actorId });
};
