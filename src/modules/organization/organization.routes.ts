import { createOrganizationSchema,updateOrganizationSchema,inviteMemberSchema, updateMemberRoleSchema } from "./organization.dto";
import { validate } from "../../shared/middleware/validate";
import {Router} from 'express';
import * as organizationController from './organization.controller';
import { authenticate } from "../../shared/middleware/auth";


const router = Router();

router.use(authenticate);

// Organization CRUD
router.post('/',
  validate(createOrganizationSchema),
  organizationController.createOrganizationHandler
);

router.get('/',
  organizationController.getUserOrganizations
);

router.get('/:id',
  organizationController.getOrganizationById
);

router.put('/:id',
  validate(updateOrganizationSchema),
  organizationController.updateOrganization
);

router.delete('/:id',
  organizationController.deleteOrganization
);

// Member management
router.get('/:id/members',
  organizationController.getMembers
);

router.post('/:id/members',
  validate(inviteMemberSchema),
  organizationController.inviteMember
);

router.put('/:id/members/:userId/role',
  validate(updateMemberRoleSchema),
  organizationController.updateMemberRole
);

router.delete('/:id/members/:userId',
  organizationController.removeMember
);

// Get current user's role
router.get('/:id/role',
  organizationController.getUserRole
);

export const organizationRoutes = router;