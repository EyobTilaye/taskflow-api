import { Router } from 'express';
import * as labelController from './label.controller';
import { authenticate } from '../../shared/middleware/auth';
import {
  requireOrgMembership,
  requirePermission,
  resolveLabelTenant,
} from '../../shared/middleware/tenant';
import { PERMISSIONS } from '../../shared/auth/permissions';
import { idempotency } from '../../shared/middleware/idempotency';
import { validate } from '../../shared/middleware/validate';
import { createLabelSchema, labelListSchema, updateLabelSchema } from './label.dto';

// Organization-scoped collection routes are mounted under `/organizations`.
const organizationLabelRoutes = Router();
organizationLabelRoutes.use(authenticate);

organizationLabelRoutes.get(
  '/:organizationId/labels',
  requireOrgMembership('organizationId'),
  validate(labelListSchema, 'query'),
  labelController.listLabels,
);

organizationLabelRoutes.post(
  '/:organizationId/labels',
  requireOrgMembership('organizationId'),
  requirePermission(PERMISSIONS.LABEL_CREATE),
  idempotency(),
  validate(createLabelSchema),
  labelController.createLabel,
);

// Label-scoped item routes are mounted under `/labels`.
const labelRoutes = Router();
labelRoutes.use(authenticate);

labelRoutes.patch(
  '/:id',
  resolveLabelTenant,
  requirePermission(PERMISSIONS.LABEL_UPDATE),
  validate(updateLabelSchema),
  labelController.updateLabel,
);

labelRoutes.delete(
  '/:id',
  resolveLabelTenant,
  requirePermission(PERMISSIONS.LABEL_DELETE),
  labelController.deleteLabel,
);

export { organizationLabelRoutes, labelRoutes };
