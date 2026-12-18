import {z} from 'zod';


export const createOrganizationSchema = z.object({
  name: z.string()
    .min(2,"Name must be atleast 2 characters")
    .max(100, "Name is to long"),
  description: z.string()
    .max(500,"Description to long")
    .optional(),
  logoUrl: z.string()
    .url('Must be valid url')
    .optional()
});

export const updateOrganizationSchema = z.object({
  name: z.string()
    .min(2,"Name must be atleast 2 characters")
    .max(100, "Name is to long")
    .optional(),
  description: z.string()
    .max(500,"Description to long")
    .optional(),
  logoUrl: z.string()
    .url('Must be valid url')
    .optional()
})


export const inviteMemberSchema = z.object({
  email: z.string()
    .email('Invalid email format'),
  role: z.enum(['ADMIN', 'MANAGER', 'MEMBER', 'GUEST'])
    .default('MEMBER')
    .optional()
});

export const updateMemberRoleSchema = z.object({
  role: z.enum(['ADMIN', 'MANAGER', 'MEMBER', 'GUEST'])
});

const organizationSortField = z
  .enum(['createdAt', 'updatedAt', 'name', 'slug'])
  .optional();
const memberSortField = z
  .enum(['joinedAt', 'role', 'createdAt', 'updatedAt'])
  .optional();
const sortOrder = z.enum(['asc', 'desc']).optional();

export const organizationListQuerySchema = z.object({
  sort: organizationSortField,
  order: sortOrder,
});

export const memberListQuerySchema = z.object({
  sort: memberSortField,
  order: sortOrder,
});

export type createOrganizationDto = z.infer<typeof createOrganizationSchema>;
export type updateOrganizationDto = z.infer<typeof updateOrganizationSchema>;
export type inviteMemberDto = z.infer<typeof inviteMemberSchema>;
export type updateMemberRoleDto = z.infer<typeof updateMemberRoleSchema>;
export type organizationListQueryDto = z.infer<typeof organizationListQuerySchema>;
export type memberListQueryDto = z.infer<typeof memberListQuerySchema>;

