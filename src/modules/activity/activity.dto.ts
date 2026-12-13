import { z } from 'zod';

const activitySortField = z.enum(['createdAt']).optional();
const sortOrder = z.enum(['asc', 'desc']).optional();

export const activityListSchema = z.object({
  page: z.coerce.number().int().positive().default(1).optional(),
  limit: z.coerce.number().int().positive().max(100).default(20).optional(),
  entityType: z.enum(['task', 'project', 'membership', 'comment', 'label', 'webhook']).optional(),
  entityId: z.string().uuid().optional(),
  sort: activitySortField,
  order: sortOrder,
});

export type ActivityListDto = z.infer<typeof activityListSchema>;
