import { Request, Response } from 'express';
import { asyncHandler } from '../../shared/middleware/asyncHandler';
import { sendSuccess, sendCreated, sendNoContent } from '../../shared/utils/response';
import * as labelService from './label.service';
import { CreateLabelDto, LabelListDto, UpdateLabelDto } from './label.dto';

const getParam = (param: string | string[]): string => {
  if (Array.isArray(param)) {
    throw new Error('Invalid parameter format');
  }
  return param;
};

export const listLabels = asyncHandler(async (req: Request, res: Response) => {
  const organizationId = getParam(req.params.organizationId);
  const { page, limit, search, sort, order } = req.query as unknown as LabelListDto;

  const result = await labelService.listLabels(organizationId, {
    page,
    limit,
    search,
    sort,
    order,
  });

  sendSuccess(res, result, 'Labels retrieved successfully');
});

export const createLabel = asyncHandler(async (req: Request, res: Response) => {
  const organizationId = getParam(req.params.organizationId);
  const actorId = req.user!.userId;
  const data = req.body as CreateLabelDto;

  const label = await labelService.createLabel(organizationId, actorId, data);
  sendCreated(res, label, `/api/v1/labels/${label.id}`, 'Label created successfully');
});

export const updateLabel = asyncHandler(async (req: Request, res: Response) => {
  const labelId = getParam(req.params.id);
  const data = req.body as UpdateLabelDto;

  const label = await labelService.updateLabel(labelId, req.organizationId!, req.user!.userId, data);
  sendSuccess(res, label, 'Label updated successfully');
});

export const deleteLabel = asyncHandler(async (req: Request, res: Response) => {
  const labelId = getParam(req.params.id);

  await labelService.deleteLabel(labelId, req.organizationId!, req.user!.userId);
  sendNoContent(res);
});
