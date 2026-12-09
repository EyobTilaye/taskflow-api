import {
  createOrganizationSchema,
  updateOrganizationSchema,
  inviteMemberSchema,
  updateMemberRoleSchema,
  organizationListQuerySchema,
  memberListQuerySchema,
} from './organization.dto';
import { validate } from '../../shared/middleware/validate';
import { Router } from 'express';
import * as organizationController from './organization.controller';
import { authenticate } from '../../shared/middleware/auth';
import { requireOrgMembership, requirePermission } from '../../shared/middleware/tenant';
import { PERMISSIONS } from '../../shared/auth/permissions';
import { idempotency } from '../../shared/middleware/idempotency';

const router = Router();

router.use(authenticate);

// Organization CRUD
router.post(
  '/',
  idempotency(),
  validate(createOrganizationSchema),
  organizationController.createOrganizationHandler,
);

router.get(
  '/',
  validate(organizationListQuerySchema, 'query'),
  organizationController.getUserOrganizations,
);

router.get('/:id', requireOrgMembership('id'), organizationController.getOrganizationById);

router.put(
  '/:id',
  requireOrgMembership('id'),
  requirePermission(PERMISSIONS.ORG_UPDATE),
  validate(updateOrganizationSchema),
  organizationController.updateOrganization,
);

router.delete(
  '/:id',
  requireOrgMembership('id'),
  requirePermission(PERMISSIONS.ORG_DELETE),
  organizationController.deleteOrganization,
);

// Member management
router.get(
  '/:id/members',
  requireOrgMembership('id'),
  validate(memberListQuerySchema, 'query'),
  organizationController.getMembers,
);

router.post(
  '/:id/members',
  requireOrgMembership('id'),
  requirePermission(PERMISSIONS.MEMBER_INVITE),
  idempotency(),
  validate(inviteMemberSchema),
  organizationController.inviteMember,
);

router.put(
  '/:id/members/:userId/role',
  requireOrgMembership('id'),
  requirePermission(PERMISSIONS.MEMBER_ROLE_UPDATE),
  validate(updateMemberRoleSchema),
  organizationController.updateMemberRole,
);

router.delete(
  '/:id/members/:userId',
  requireOrgMembership('id'),
  requirePermission(PERMISSIONS.MEMBER_REMOVE),
  organizationController.removeMember,
);

// Get current user's role
router.get('/:id/role', requireOrgMembership('id'), organizationController.getUserRole);

export const organizationRoutes = router;
