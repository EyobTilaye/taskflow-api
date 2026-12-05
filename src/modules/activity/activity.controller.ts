import { Request, Response } from 'express';
import { asyncHandler } from '../../shared/middleware/asyncHandler';
import { sendSuccess } from '../../shared/utils/response';
import * as activityService from './activity.service';
import { ActivityListDto } from './activity.dto';

const getParam = (param: string | string[]): string => {
  if (Array.isArray(param)) {
    throw new Error('Invalid parameter format');
  }
  return param;
};

export const listOrganizationActivity = asyncHandler(async (req: Request, res: Response) => {
  const organizationId = getParam(req.params.organizationId);
  const query = req.query as unknown as ActivityListDto;

  const result = await activityService.listOrganizationActivity(organizationId, {
    page: query.page,
    limit: query.limit,
    entityType: query.entityType,
    entityId: query.entityId,
    sort: query.sort,
    order: query.order,
  });

  sendSuccess(res, result, 'Activity retrieved successfully');
});
