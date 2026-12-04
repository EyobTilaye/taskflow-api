import { z } from 'zod';

export const activityListSchema = z.object({
  page: z.coerce.number().int().positive().default(1).optional(),
  limit: z.coerce.number().int().positive().max(100).default(20).optional(),
  entityType: z.enum(['task', 'project', 'membership']).optional(),
  entityId: z.string().uuid().optional(),
});

export type ActivityListDto = z.infer<typeof activityListSchema>;
