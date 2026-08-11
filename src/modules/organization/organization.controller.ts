import { asyncHandler } from "../../shared/middleware/asyncHandler";
import {Request, Response} from "express";
import { sendSuccess } from "../../shared/utils/response";
import { createOrganizationDto } from "./organization.dto";
import * as organizationService from "./organization.service";
import { InviteMemberInput } from "./organization.type";



export const createOrganizationHandler = asyncHandler(async (req: Request,res: Response)=>{
  const userId = req.user!.userId;
  const data = req.body as createOrganizationDto;

  const organization = await organizationService.createOrganization(userId,data);

  
  sendSuccess(res,organization,'Create Organization - WIP');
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
    const userId = (req as any).user?.userId;
    console.log("userId: "+ userId)
    const data = req.body as any;

    const organization = await organizationService.updateOrganization(id,userId,data);
    
    sendSuccess(res, organization, 'Organization updated successfully');
  }
);

export const deleteOrganization = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params as {id: string};
    const userId = (req as any).user?.userId;

    await organizationService.deleteOrganization(id, userId);
    
    sendSuccess(res, null, 'Organization deleted successfully', 204);
  }
);

export const getUserOrganizations = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const organizations = await organizationService.getUserOrganizations(userId);
  sendSuccess(res, organizations, 'Organizations retrieved successfully');
});


export const inviteMember = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params as {id: string};
  const userId = req.user!.userId;
  const data = req.body as InviteMemberInput;

  const membership = await organizationService.inviteMember(id, userId, data);
  sendSuccess(res, membership, 'Member invited successfully', 201);
});

// Get organization members
export const getMembers = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params as {id: string};
  const members = await organizationService.getMembers(id);
  sendSuccess(res, members, 'Members retrieved successfully');
});

// Update member role
export const updateMemberRole = asyncHandler(async (req: Request, res: Response) => {
  const { id, userId: targetUserId } = req.params as {id: string, userId: string};
  const adminId = req.user!.userId;
  const { role } = req.body;

  const membership = await organizationService.updateMemberRole(id, adminId, targetUserId, role);
  sendSuccess(res, membership, 'Member role updated successfully');
});

// Remove member
export const removeMember = asyncHandler(async (req: Request, res: Response) => {
  const { id, userId: targetUserId } = req.params as {id: string, userId: string};
  const adminId = req.user!.userId;

  await organizationService.removeMember(id, adminId, targetUserId);
  sendSuccess(res, null, 'Member removed successfully', 204);
});

// Get current user's role in organization
export const getUserRole = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params as {id: string};
  const userId = req.user!.userId;

  const role = await organizationService.getUserRoleInOrganization(userId, id);
  sendSuccess(res, { role }, 'User role retrieved successfully');
});
