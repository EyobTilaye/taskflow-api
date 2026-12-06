import { z } from 'zod';

const labelName = z.string().trim().min(1, 'Name is required').max(50, 'Name is too long');

const labelColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Color must be a hex value like #64748b');

export const createLabelSchema = z
  .object({
    name: labelName,
    color: labelColor.optional(),
  })
  .strict();

export const updateLabelSchema = z
  .object({
    name: labelName.optional(),
    color: labelColor.optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field to update must be provided',
  });

const labelSortField = z.enum(['createdAt', 'updatedAt', 'name', 'color']).optional();
const sortOrder = z.enum(['asc', 'desc']).optional();

export const labelListSchema = z.object({
  page: z.coerce.number().int().positive().default(1).optional(),
  limit: z.coerce.number().int().positive().max(100).default(20).optional(),
  search: z.string().trim().max(50).optional(),
  sort: labelSortField,
  order: sortOrder,
});

export type CreateLabelDto = z.infer<typeof createLabelSchema>;
export type UpdateLabelDto = z.infer<typeof updateLabelSchema>;
export type LabelListDto = z.infer<typeof labelListSchema>;
