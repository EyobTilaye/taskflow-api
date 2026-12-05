import { z } from 'zod';
import { ProjectStatus } from '@prisma/client';

export const createProjectSchema = z.object({
  name: z.string()
    .min(2, "Project name must be at least 2 characters")
    .max(100, "Project name is too long"),
  key: z.string()
    .min(2, "Project key must be at least 2 characters")
    .max(10, "Project key is too long")
    .regex(/^[A-Z0-9]+$/, "Project key must be uppercase letters and numbers only")
    .optional(),
  description: z.string()
    .max(500, "Description is too long")
    .optional(),
  startDate: z.string()
    .datetime()
    .transform(str => new Date(str))
    .optional(),
  endDate: z.string()
    .datetime()
    .transform(str => new Date(str))
    .optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
});

export const updateProjectSchema = z.object({
  name: z.string()
    .min(2, "Project name must be at least 2 characters")
    .max(100, "Project name is too long")
    .optional(),
  key: z.string()
    .min(2, "Project key must be at least 2 characters")
    .max(10, "Project key is too long")
    .regex(/^[A-Z0-9]+$/, "Project key must be uppercase letters and numbers only")
    .optional(),
  description: z.string()
    .max(500, "Description is too long")
    .optional(),
  status: z.nativeEnum(ProjectStatus).optional(),
  startDate: z.string()
    .datetime()
    .transform(str => new Date(str))
    .optional(),
  endDate: z.string()
    .datetime()
    .transform(str => new Date(str))
    .optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
});


const projectSortField = z.enum(['createdAt', 'updatedAt', 'name', 'key', 'status']).optional();
const sortOrder = z.enum(['asc', 'desc']).optional();

export const projectListSchema = z.object({
  page: z.coerce.number()
    .int()
    .positive()
    .default(1)
    .optional(),
  limit: z.coerce.number()
    .int()
    .positive()
    .max(100)
    .default(10)
    .optional(),
  status: z.nativeEnum(ProjectStatus).optional(),
  search: z.string().optional(),
  sort: projectSortField,
  order: sortOrder,
});
export type CreateProjectDto = z.infer<typeof createProjectSchema>;
export type UpdateProjectDto = z.infer<typeof updateProjectSchema>;
export type ProjectListDto = z.infer<typeof projectListSchema>;