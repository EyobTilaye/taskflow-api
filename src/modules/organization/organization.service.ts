import { invalidateMembership, invalidateOrganizationMemberships } from './membership.cache';
import { enqueueInviteEmail } from '../../jobs/email.job';
import { prisma } from '../../lib/prisma';
import * as repository from "./organization.repository";
import * as activityRepository from '../activity/activity.repository';
import { OrganizationResponse,UpdateOrganizationInput,createOrganizationInput, InviteMemberInput, MembershipResponse} from "./organization.type";
import { AuthorizationError, BadRequestError, ConflictError, NotFoundError } from "../../shared/types/errors";
import { logger } from "../../shared/utils/logger/logger";
import slugify from "slugify";
import * as userRepository from "../user/user.repository"
import { MembershipRole, Organization } from "@prisma/client";
import { PERMISSIONS, can, type Permission } from "../../shared/auth/permissions";


//helper functions
const excludeSensitiveData = (org: Organization): OrganizationResponse => {
  const { deletedAt: _deletedAt, ...safeOrg } = org;
  return safeOrg;
};

/**
 * Central RBAC for organization and member actions: membership plus the
 * permission matrix. Returns the actor's role so hierarchy rules that a flat
 * permission map cannot express (owner role is immutable; only the owner may
 * promote to or remove an ADMIN) stay explicit at the call site.
 */
const authorizeOrganization = (
  membership: { role: MembershipRole } | null | undefined,
  permission: Permission,
  message: string,
): MembershipRole => {
  if (!membership || !can(membership.role, permission)) {
    throw new AuthorizationError(message);
  }
  return membership.role;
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
  await repository.addMember(prisma, {organizationId: organization.id,userId,role: "OWNER"});
  await invalidateMembership(userId, organization.id);


  logger.info(`Organization create: ${organization.name}`,{
    organizationId: organization.id,
    userId,
    slug
  });

  return {...organization,role: 'OWNER'};

};

type OrganizationWithMemberships = NonNullable<Awaited<ReturnType<typeof repository.findById>>>;

export const getOrganizationById = async (id: string): Promise<OrganizationWithMemberships> => {
  const organization = await repository.findById(id);
  if (!organization || organization.deletedAt) {
    throw new NotFoundError("Organization");

  }
  return organization;
};

export const updateOrganization = async(id: string, userId: string, data: UpdateOrganizationInput): Promise<OrganizationResponse> =>{
  const organization = await repository.findById(id);
  if(!organization || organization.deletedAt){
    throw new NotFoundError("Organization");
  }

  const membership = await repository.getUserRole(userId,id);
  authorizeOrganization(
    membership,
    PERMISSIONS.ORG_UPDATE,
    "You dont have permission to update this organization",
  );
   // If name is being updated, check slug
  if (data.name) {
    const newSlug = slugify(data.name, { lower: true, strict: true });
    if (newSlug !== organization.slug) {
      const existing = await repository.findBySlug(newSlug);
      if (existing && existing.id !== id) {
        throw new ConflictError('Organization with this name already exists');
      }
      data = { ...data, slug: newSlug };
    }
  }

  const updated = await repository.update(id, data);
  logger.info(`Organization updated: ${updated.name} by user ${userId}`);
  return excludeSensitiveData(updated);

};


export const deleteOrganization = async (id: string, userId: string): Promise<void> => {
  const organization = await repository.findById(id);
  if (!organization || organization.deletedAt) {
    throw new NotFoundError("Organization");

  }

  const membership = await repository.getUserRole(userId, id);
  authorizeOrganization(
    membership,
    PERMISSIONS.ORG_DELETE,
    "Only the owner can delete this organization",
  );

  await repository.update(id, { deletedAt: new Date() });
  await invalidateOrganizationMemberships(id);
  logger.info(`Organization deleted: ${organization.name} by user ${userId}`);
};

export const getUserOrganizations = async (userId: string, sort?: string, order?: 'asc' | 'desc'): Promise<OrganizationResponse[]> => {
  const organizations = await repository.findByUserId(userId, sort, order);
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
    throw new NotFoundError("Organization");

  }

  // Check if inviter has permission
  const inviterMembership = await repository.getUserRole(inviterId, organizationId);
  authorizeOrganization(
    inviterMembership,
    PERMISSIONS.MEMBER_INVITE,
    "You don't have permission to invite members",
  );

  // Find user by email
  const user = await userRepository.findByEmail(data.email);
  if (!user) {
    throw new NotFoundError("User not found. Please ask them to register first.");
  }

  // Check if already a member
  const existingMembership = await repository.getUserRole(user.id, organizationId);
  if (existingMembership) {
    throw new ConflictError("User is already a member of this organization");
  }

  // Add member and record the audit log atomically.
  const membership = await prisma.$transaction(async (tx) => {
    const created = await repository.addMember(tx, {
      organizationId,
      userId: user.id,
      role: data.role || 'MEMBER',
      invitedBy: inviterId,
    });

    await activityRepository.record(tx, {
      organizationId,
      actorId: inviterId,
      entityType: 'membership',
      entityId: created.id,
      action: 'membership.invited',
      metadata: { userId: user.id, email: user.email, role: created.role },
    });

    return created;
  });
  await invalidateMembership(user.id, organizationId);

  // Best-effort: enqueueInviteEmail swallows queue failures so a Redis outage
  // never turns a successful invite into an error.
  await enqueueInviteEmail({
    to: user.email,
    organizationName: organization.name,
    role: membership.role,
  });

  logger.info(`User ${user.email} invited to organization ${organization.name} by ${inviterId}`);
  return membership;
};

export const getMembers = async (organizationId: string, sort?: string, order?: 'asc' | 'desc'): Promise<MembershipResponse[]> => {
  const organization = await repository.findById(organizationId);
  if (!organization || organization.deletedAt) {
    throw new NotFoundError("Organization");

  }

  return repository.getMembers(organizationId, sort, order);
};

export const updateMemberRole = async (
  organizationId: string,
  adminId: string,
  userId: string,
  role: string  // This comes from request body as string
): Promise<MembershipResponse> => {
  const organization = await repository.findById(organizationId);
  if (!organization || organization.deletedAt) {
    throw new NotFoundError("Organization");

  }

  const adminMembership = await repository.getUserRole(adminId, organizationId);
  const adminRole = authorizeOrganization(
    adminMembership,
    PERMISSIONS.MEMBER_ROLE_UPDATE,
    "You don't have permission to update member roles",
  );

  const targetMembership = await repository.getUserRole(userId, organizationId);
  if (!targetMembership) {
    throw new NotFoundError("User is not a member of this organization");
  }

  if (targetMembership.role === MembershipRole.OWNER) {
    throw new AuthorizationError("Cannot change the role of the organization owner");
  }

  const roleEnum = role as MembershipRole;
  
  if (!Object.values(MembershipRole).includes(roleEnum)) {
    throw new BadRequestError("Invalid role");
  }

  // Hierarchy rule a flat permission map cannot express: only the owner may
  // promote another member to ADMIN.
  if (roleEnum === MembershipRole.ADMIN && adminRole !== MembershipRole.OWNER) {
    throw new AuthorizationError("Only the owner can make someone an admin");
  }

  const updated = await prisma.$transaction(async (tx) => {
    const membership = await repository.updateMemberRole(tx, userId, organizationId, roleEnum);

    await activityRepository.record(tx, {
      organizationId,
      actorId: adminId,
      entityType: 'membership',
      entityId: targetMembership.id,
      action: 'membership.role_updated',
      metadata: { userId, from: targetMembership.role, to: roleEnum },
    });

    return membership;
  });
  await invalidateMembership(userId, organizationId);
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
    throw new NotFoundError("Organization");

  }

  // Check if admin has permission
  const adminMembership = await repository.getUserRole(adminId, organizationId);
  const adminRole = authorizeOrganization(
    adminMembership,
    PERMISSIONS.MEMBER_REMOVE,
    "You don't have permission to remove members",
  );

  // Check if target user is a member
  const targetMembership = await repository.getUserRole(userId, organizationId);
  if (!targetMembership) {
    throw new NotFoundError("User is not a member of this organization");
  }

  // Cannot remove owner
  if (targetMembership.role === MembershipRole.OWNER) {
    throw new AuthorizationError("Cannot remove the organization owner");
  }

  // Hierarchy rule: only the owner can remove an admin.
  if (targetMembership.role === MembershipRole.ADMIN && adminRole !== MembershipRole.OWNER) {
    throw new AuthorizationError("Only the owner can remove an admin");
  }

  await prisma.$transaction(async (tx) => {
    await repository.removeMember(tx, userId, organizationId);

    await activityRepository.record(tx, {
      organizationId,
      actorId: adminId,
      entityType: 'membership',
      entityId: targetMembership.id,
      action: 'membership.removed',
      metadata: { userId, role: targetMembership.role },
    });
  });
  await invalidateMembership(userId, organizationId);
  logger.info(`User ${userId} removed from organization ${organizationId} by ${adminId}`);
};

export const getUserRoleInOrganization = async (
  userId: string,
  organizationId: string
): Promise<string | null> => {
  const membership = await repository.getUserRole(userId, organizationId);
  return membership?.role || null;
};