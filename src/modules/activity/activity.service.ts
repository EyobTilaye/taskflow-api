import * as repository from './activity.repository';
import { ActivityListParams, ActivityResponse } from './activity.types';
import { PaginatedResponse } from '../../shared/types';
import { buildPaginatedResponse } from '../../shared/utils/pagination';

export const listOrganizationActivity = async (
  organizationId: string,
  params: ActivityListParams,
): Promise<PaginatedResponse<ActivityResponse>> => {
  const page = params.page || 1;
  const limit = Math.min(params.limit || 20, 100);
  const skip = (page - 1) * limit;

  const { activity, total } = await repository.listByOrganization(organizationId, {
    skip,
    take: limit,
    entityType: params.entityType,
    entityId: params.entityId,
    sort: params.sort,
    order: params.order,
  });

  return buildPaginatedResponse(activity as ActivityResponse[], total, page, limit);
};
