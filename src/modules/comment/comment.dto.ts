import { z } from 'zod';

const content = z.string().trim().min(1).max(5000);

export const createCommentSchema = z.object({ content });
export const updateCommentSchema = z.object({ content });

export const commentListSchema = z.object({
  page: z.coerce.number().int().positive().default(1).optional(),
  limit: z.coerce.number().int().positive().max(100).default(20).optional(),
  sort: z.enum(['createdAt']).optional(),
  order: z.enum(['asc', 'desc']).optional(),
});

export type CreateCommentDto = z.infer<typeof createCommentSchema>;
export type UpdateCommentDto = z.infer<typeof updateCommentSchema>;
export type CommentListDto = z.infer<typeof commentListSchema>;
