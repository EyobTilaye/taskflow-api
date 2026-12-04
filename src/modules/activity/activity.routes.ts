import { Router } from 'express';
import * as activityController from './activity.controller';
import { validate } from '../../shared/middleware/validate';
import { authenticate } from '../../shared/middleware/auth';
import { requireOrgMembership } from '../../shared/middleware/tenant';
import { activityListSchema } from './activity.dto';

const router = Router();

router.use(authenticate);

// Read-only: logs have no create/update/delete endpoints. They are written
// only by the services that perform the underlying mutation.
router.get(
  '/organizations/:organizationId/activity',
  requireOrgMembership('organizationId'),
  validate(activityListSchema, 'query'),
  activityController.listOrganizationActivity,
);

export const activityRoutes = router;
