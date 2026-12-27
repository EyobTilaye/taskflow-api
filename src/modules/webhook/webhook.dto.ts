import { z } from 'zod';
import { webhookUrlError } from '../../shared/utils/webhook-url';

export const webhookEventSchema = z.enum(['task.done']);

const webhookUrlSchema = z
  .string()
  .url()
  .superRefine((value, ctx) => {
    const error = webhookUrlError(value);
    if (error) {
      ctx.addIssue({ code: 'custom', message: error });
    }
  });

export const createWebhookSchema = z
  .object({
    url: webhookUrlSchema,
    events: z.array(webhookEventSchema).min(1).default(['task.done']),
    active: z.boolean().optional(),
  })
  .strict();

export const updateWebhookSchema = z
  .object({
    url: webhookUrlSchema.optional(),
    events: z.array(webhookEventSchema).min(1).optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required',
  });

export const webhookListSchema = z.object({
  page: z.coerce.number().int().positive().default(1).optional(),
  limit: z.coerce.number().int().positive().max(100).default(20).optional(),
});

export const webhookDeliveryListSchema = webhookListSchema.extend({
  status: z.enum(['PENDING', 'SUCCESS', 'FAILED']).optional(),
  event: webhookEventSchema.optional(),
});

export type CreateWebhookDto = z.infer<typeof createWebhookSchema>;
export type UpdateWebhookDto = z.infer<typeof updateWebhookSchema>;
export type WebhookListDto = z.infer<typeof webhookListSchema>;
export type WebhookDeliveryListDto = z.infer<typeof webhookDeliveryListSchema>;
