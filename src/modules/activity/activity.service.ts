import * as repository from './activity.repository';
import { ActivityListParams, ActivityResponse } from './activity.types';

export const listOrganizationActivity = async (
  organizationId: string,
  params: ActivityListParams,
): Promise<{
  activity: ActivityResponse[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> => {
  const page = params.page || 1;
  const limit = Math.min(params.limit || 20, 100);
  const skip = (page - 1) * limit;

  const { activity, total } = await repository.listByOrganization(organizationId, {
    skip,
    take: limit,
    entityType: params.entityType,
    entityId: params.entityId,
  });

  return {
    activity: activity as ActivityResponse[],
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
};
