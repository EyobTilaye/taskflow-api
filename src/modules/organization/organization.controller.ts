import { asyncHandler } from "../../shared/middleware/asyncHandler";
import {Request, Response} from "express";
import { sendSuccess, sendCreated, sendNoContent } from "../../shared/utils/response";
import {
  createOrganizationDto,
  updateOrganizationDto,
  updateMemberRoleDto,
  organizationListQueryDto,
  memberListQueryDto,
} from "./organization.dto";
import * as organizationService from "./organization.service";
import { InviteMemberInput } from "./organization.type";



export const createOrganizationHandler = asyncHandler(async (req: Request,res: Response)=>{
  const userId = req.user!.userId;
  const data = req.body as createOrganizationDto;

  const organization = await organizationService.createOrganization(userId,data);

  
  sendCreated(res, organization, `/api/v1/organizations/${organization.id}`, 'Organization created successfully');
});


export const getOrganizationById = asyncHandler(async(req: Request, res: Response)=>{
  const { id } = req.params as {id: string};
  const organization = await organizationService.getOrganizationById(id);
  sendSuccess(res, organization, 'Organization retrieved successfully');

});

export const getOrganization = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params as {id: string};
    const organization = await organizationService.getOrganizationById(id);
    sendSuccess(res, organization, 'Organization retrieved successfully');
  }
);

export const updateOrganization = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params as {id: string};
    const userId = req.user!.userId;
    const data = req.body as updateOrganizationDto;

    const organization = await organizationService.updateOrganization(id,userId,data);
    
    sendSuccess(res, organization, 'Organization updated successfully');
  }
);

export const deleteOrganization = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params as {id: string};
    const userId = req.user!.userId;

    await organizationService.deleteOrganization(id, userId);
    
    sendNoContent(res);
  }
);

export const getUserOrganizations = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const { sort, order } = req.query as unknown as organizationListQueryDto;
  const organizations = await organizationService.getUserOrganizations(userId, sort, order);
  sendSuccess(res, organizations, 'Organizations retrieved successfully');
});


export const inviteMember = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params as {id: string};
  const userId = req.user!.userId;
  const data = req.body as InviteMemberInput;

  const membership = await organizationService.inviteMember(id, userId, data);
  sendCreated(res, membership, `/api/v1/organizations/${id}/members/${membership.userId}`, 'Member invited successfully');
});

// Get organization members
export const getMembers = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params as {id: string};
  const { sort, order } = req.query as unknown as memberListQueryDto;
  const members = await organizationService.getMembers(id, sort, order);
  sendSuccess(res, members, 'Members retrieved successfully');
});

// Update member role
export const updateMemberRole = asyncHandler(async (req: Request, res: Response) => {
  const { id, userId: targetUserId } = req.params as {id: string, userId: string};
  const adminId = req.user!.userId;
  const { role } = req.body as updateMemberRoleDto;

  const membership = await organizationService.updateMemberRole(id, adminId, targetUserId, role);
  sendSuccess(res, membership, 'Member role updated successfully');
});

// Remove member
export const removeMember = asyncHandler(async (req: Request, res: Response) => {
  const { id, userId: targetUserId } = req.params as {id: string, userId: string};
  const adminId = req.user!.userId;

  await organizationService.removeMember(id, adminId, targetUserId);
  sendNoContent(res);
});

// Get current user's role in organization
export const getUserRole = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params as {id: string};
  const userId = req.user!.userId;

  const role = await organizationService.getUserRoleInOrganization(userId, id);
  sendSuccess(res, { role }, 'User role retrieved successfully');
});
