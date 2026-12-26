import { Request, Response } from 'express';
import { asyncHandler } from '../../shared/middleware/asyncHandler';
import { sendSuccess, sendCreated, sendNoContent } from '../../shared/utils/response';
import * as webhookService from './webhook.service';
import {
  CreateWebhookDto,
  UpdateWebhookDto,
  WebhookDeliveryListDto,
  WebhookListDto,
} from './webhook.dto';

const getParam = (param: string | string[]): string => {
  if (Array.isArray(param)) {
    throw new Error('Invalid parameter format');
  }
  return param;
};

export const listWebhooks = asyncHandler(async (req: Request, res: Response) => {
  const organizationId = getParam(req.params.organizationId);
  const { page, limit } = req.query as unknown as WebhookListDto;

  const result = await webhookService.listWebhookEndpoints(organizationId, { page, limit });

  sendSuccess(res, result, 'Webhook endpoints retrieved successfully');
});

export const createWebhook = asyncHandler(async (req: Request, res: Response) => {
  const organizationId = getParam(req.params.organizationId);
  const actorId = req.user!.userId;
  const data = req.body as CreateWebhookDto;

  const webhook = await webhookService.createWebhookEndpoint(organizationId, actorId, data);
  sendCreated(
    res,
    webhook,
    `/api/v1/organizations/${organizationId}/webhooks/${webhook.id}`,
    'Webhook endpoint created successfully',
  );
});

export const updateWebhook = asyncHandler(async (req: Request, res: Response) => {
  const webhookId = getParam(req.params.id);
  const data = req.body as UpdateWebhookDto;

  const webhook = await webhookService.updateWebhookEndpoint(
    webhookId,
    req.organizationId!,
    req.user!.userId,
    data,
  );
  sendSuccess(res, webhook, 'Webhook endpoint updated successfully');
});

export const deleteWebhook = asyncHandler(async (req: Request, res: Response) => {
  const webhookId = getParam(req.params.id);

  await webhookService.deleteWebhookEndpoint(webhookId, req.organizationId!, req.user!.userId);
  sendNoContent(res);
});

export const rotateWebhookSecret = asyncHandler(async (req: Request, res: Response) => {
  const webhookId = getParam(req.params.id);

  const result = await webhookService.rotateWebhookSecret(
    webhookId,
    req.organizationId!,
    req.user!.userId,
  );
  sendSuccess(res, result, 'Webhook secret rotated successfully');
});

export const listWebhookDeliveries = asyncHandler(async (req: Request, res: Response) => {
  const organizationId = getParam(req.params.organizationId);
  const webhookId = getParam(req.params.id);
  const query = req.query as unknown as WebhookDeliveryListDto;

  const result = await webhookService.listWebhookDeliveries(webhookId, organizationId, query);
  sendSuccess(res, result, 'Webhook deliveries retrieved successfully');
});
