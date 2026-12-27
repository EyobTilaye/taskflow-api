import { Router } from 'express';
import * as webhookController from './webhook.controller';
import { authenticate } from '../../shared/middleware/auth';
import { requireOrgMembership, requirePermission } from '../../shared/middleware/tenant';
import { PERMISSIONS } from '../../shared/auth/permissions';
import { idempotency } from '../../shared/middleware/idempotency';
import { validate } from '../../shared/middleware/validate';
import {
  createWebhookSchema,
  updateWebhookSchema,
  webhookDeliveryListSchema,
  webhookListSchema,
} from './webhook.dto';

// Webhook management is nested under its organization so tenant resolution is
// always driven by the organization id in the path, never by the endpoint id.
const organizationWebhookRoutes = Router();
organizationWebhookRoutes.use(authenticate);

organizationWebhookRoutes.get(
  '/:organizationId/webhooks',
  requireOrgMembership('organizationId'),
  requirePermission(PERMISSIONS.WEBHOOK_MANAGE),
  validate(webhookListSchema, 'query'),
  webhookController.listWebhooks,
);

organizationWebhookRoutes.post(
  '/:organizationId/webhooks',
  requireOrgMembership('organizationId'),
  requirePermission(PERMISSIONS.WEBHOOK_MANAGE),
  idempotency(),
  validate(createWebhookSchema),
  webhookController.createWebhook,
);

organizationWebhookRoutes.patch(
  '/:organizationId/webhooks/:id',
  requireOrgMembership('organizationId'),
  requirePermission(PERMISSIONS.WEBHOOK_MANAGE),
  validate(updateWebhookSchema),
  webhookController.updateWebhook,
);

organizationWebhookRoutes.delete(
  '/:organizationId/webhooks/:id',
  requireOrgMembership('organizationId'),
  requirePermission(PERMISSIONS.WEBHOOK_MANAGE),
  webhookController.deleteWebhook,
);

organizationWebhookRoutes.post(
  '/:organizationId/webhooks/:id/rotate-secret',
  requireOrgMembership('organizationId'),
  requirePermission(PERMISSIONS.WEBHOOK_MANAGE),
  webhookController.rotateWebhookSecret,
);

organizationWebhookRoutes.get(
  '/:organizationId/webhooks/:id/deliveries',
  requireOrgMembership('organizationId'),
  requirePermission(PERMISSIONS.WEBHOOK_MANAGE),
  validate(webhookDeliveryListSchema, 'query'),
  webhookController.listWebhookDeliveries,
);

export { organizationWebhookRoutes };
