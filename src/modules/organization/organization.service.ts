import * as repository from "./organization.repository";
import { OrganizationResponse,UpdateOrganizationInput,createOrganizationInput, InviteMemberInput, MembershipResponse} from "./organization.type";
import { ConflictError } from "../../shared/types/errors";
import { logger } from "../../shared/utils/logger/logger";
import slugify from "slugify";
import { createAppError } from "../../shared/middleware/errorHandler";
import * as userRepository from "../user/user.repository"
import { MembershipRole } from "@prisma/client";


//helper functions
const excludeSensitiveData = (org: any): OrganizationResponse => {
  const { deletedAt, ...safeOrg } = org;
  return safeOrg;
};


export const createOrganization = async(userId: string, data: createOrganizationInput): Promise<OrganizationResponse> =>{

  const slug = slugify(data.name, { 
    lower: true, 
    strict: true,
    remove: /[*+~.()'"!:@]/g // Remove these characters
  });

  const isNameExist = await repository.findBySlug(slug);
  if(isNameExist) throw new ConflictError('Organization with this name is already exists');
  
  const organization = await repository.create({
    name: data.name,
    slug,
    description: data.description || null,
    logoUrl: data.logoUrl || null
  });


  //add owner using the userId and membershipRole - owner
  await repository.addMember({organizationId: organization.id,userId,role: "OWNER"});


  logger.info(`Organization create: ${organization.name}`,{
    organizationId: organization.id,
    userId,
    slug
  });

  return {...organization,role: 'OWNER'};

};

export const getOrganizationById = async (id: string): Promise<any> => {
  const organization = await repository.findById(id);
  if (!organization || organization.deletedAt) {
    throw createAppError("Organization not found", 404);
  }
  return organization;
};

export const updateOrganization = async(id: string, userId: string, data: UpdateOrganizationInput): Promise<OrganizationResponse> =>{
  const organization = await repository.findById(id);
  if(!organization || organization.deletedAt){
    throw createAppError("Organization not found",404);
  }

  const membership = await repository.getUserRole(userId,id);
  if(!membership || !['OWNER','ADMIN'].includes(membership.role)){
    throw createAppError("You dont have permission to update this organization", 403);
  }
   // If name is being updated, check slug
  if (data.name) {
    const newSlug = slugify(data.name, { lower: true, strict: true });
    if (newSlug !== organization.slug) {
      const existing = await repository.findBySlug(newSlug);
      if (existing && existing.id !== id) {
        throw createAppError('Organization with this name already exists', 409);
      }
      data = { ...data, slug: newSlug } as any;
    }
  }

  const updated = await repository.update(id, data);
  logger.info(`Organization updated: ${updated.name} by user ${userId}`);
  return excludeSensitiveData(updated);

};


export const deleteOrganization = async (id: string, userId: string): Promise<void> => {
  const organization = await repository.findById(id);
  if (!organization || organization.deletedAt) {
    throw createAppError("Organization not found", 404);
  }

  const membership = await repository.getUserRole(userId, id);
  if (!membership || membership.role !== 'OWNER') {
    throw createAppError("Only the owner can delete this organization", 403);
  }

  await repository.update(id, { deletedAt: new Date() });
  logger.info(`Organization deleted: ${organization.name} by user ${userId}`);
};

export const getUserOrganizations = async (userId: string): Promise<OrganizationResponse[]> => {
  const organizations = await repository.findByUserId(userId);
  return organizations.map(excludeSensitiveData);
};

export const inviteMember = async (
  organizationId: string,
  inviterId: string,
  data: InviteMemberInput
): Promise<MembershipResponse> => {
  // Check if organization exists
  const organization = await repository.findById(organizationId);
  if (!organization || organization.deletedAt) {
    throw createAppError("Organization not found", 404);
  }

  // Check if inviter has permission
  const inviterMembership = await repository.getUserRole(inviterId, organizationId);
  if (!inviterMembership || !['OWNER', 'ADMIN'].includes(inviterMembership.role)) {
    throw createAppError("You don't have permission to invite members", 403);
  }

  // Find user by email
  const user = await userRepository.findByEmail(data.email);
  if (!user) {
    throw createAppError("User not found. Please ask them to register first.", 404);
  }

  // Check if already a member
  const existingMembership = await repository.getUserRole(user.id, organizationId);
  if (existingMembership) {
    throw createAppError("User is already a member of this organization", 409);
  }

  // Add member
  const membership = await repository.addMember({
    organizationId,
    userId: user.id,
    role: data.role || 'MEMBER',
    invitedBy: inviterId
  });

  logger.info(`User ${user.email} invited to organization ${organization.name} by ${inviterId}`);
  return membership;
};

export const getMembers = async (organizationId: string): Promise<MembershipResponse[]> => {
  const organization = await repository.findById(organizationId);
  if (!organization || organization.deletedAt) {
    throw createAppError("Organization not found", 404);
  }

  return repository.getMembers(organizationId);
};

export const updateMemberRole = async (
  organizationId: string,
  adminId: string,
  userId: string,
  role: string  // This comes from request body as string
): Promise<MembershipResponse> => {
  const organization = await repository.findById(organizationId);
  if (!organization || organization.deletedAt) {
    throw createAppError("Organization not found", 404);
  }

  const adminMembership = await repository.getUserRole(adminId, organizationId);
  if (!adminMembership || !['OWNER', 'ADMIN'].includes(adminMembership.role)) {
    throw createAppError("You don't have permission to update member roles", 403);
  }

  const targetMembership = await repository.getUserRole(userId, organizationId);
  if (!targetMembership) {
    throw createAppError("User is not a member of this organization", 404);
  }

  if (targetMembership.role === MembershipRole.OWNER) {
    throw createAppError("Cannot change the role of the organization owner", 403);
  }

  const roleEnum = role as MembershipRole;
  
  if (!Object.values(MembershipRole).includes(roleEnum)) {
    throw createAppError("Invalid role", 400);
  }

  if (roleEnum === MembershipRole.ADMIN && adminMembership.role !== MembershipRole.OWNER) {
    throw createAppError("Only the owner can make someone an admin", 403);
  }

  const updated = await repository.updateMemberRole(userId, organizationId, roleEnum);
  logger.info(`Role updated for user ${userId} in organization ${organizationId} to ${role}`);
  return updated;
};

export const removeMember = async (
  organizationId: string,
  adminId: string,
  userId: string
): Promise<void> => {
  // Check if organization exists
  const organization = await repository.findById(organizationId);
  if (!organization || organization.deletedAt) {
    throw createAppError("Organization not found", 404);
  }

  // Check if admin has permission
  const adminMembership = await repository.getUserRole(adminId, organizationId);
  if (!adminMembership || !['OWNER', 'ADMIN'].includes(adminMembership.role)) {
    throw createAppError("You don't have permission to remove members", 403);
  }

  // Check if target user is a member
  const targetMembership = await repository.getUserRole(userId, organizationId);
  if (!targetMembership) {
    throw createAppError("User is not a member of this organization", 404);
  }

  // Cannot remove owner
  if (targetMembership.role === 'OWNER') {
    throw createAppError("Cannot remove the organization owner", 403);
  }

  // Admin cannot remove another admin (only owner can)
  if (targetMembership.role === 'ADMIN' && adminMembership.role !== 'OWNER') {
    throw createAppError("Only the owner can remove an admin", 403);
  }

  await repository.removeMember(userId, organizationId);
  logger.info(`User ${userId} removed from organization ${organizationId} by ${adminId}`);
};

export const getUserRoleInOrganization = async (
  userId: string,
  organizationId: string
): Promise<string | null> => {
  const membership = await repository.getUserRole(userId, organizationId);
  return membership?.role || null;
};