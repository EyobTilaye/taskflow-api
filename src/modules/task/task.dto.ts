import { z } from 'zod';
import { TaskPriority, TaskStatus } from '@prisma/client';

export const createTaskSchema = z.object({
  title: z.string().min(1, 'Title is required').max(200, 'Title is too long'),
  description: z.string().max(5000, 'Description is too long').optional(),
  status: z.nativeEnum(TaskStatus).optional(),
  priority: z.nativeEnum(TaskPriority).optional(),
  assigneeId: z.string().uuid('Invalid assignee id').nullable().optional(),
  dueDate: z.string().datetime().transform((str) => new Date(str)).optional(),
  estimatedHours: z.number().min(0, 'Estimated hours must be >= 0').optional(),
  actualHours: z.number().min(0, 'Actual hours must be >= 0').optional(),
});

export const updateTaskSchema = z
  .object({
    title: z.string().min(1, 'Title is required').max(200, 'Title is too long').optional(),
    description: z.string().max(5000, 'Description is too long').nullable().optional(),
    status: z.nativeEnum(TaskStatus).optional(),
    priority: z.nativeEnum(TaskPriority).optional(),
    assigneeId: z.string().uuid('Invalid assignee id').nullable().optional(),
    dueDate: z
      .string()
      .datetime()
      .transform((str) => new Date(str))
      .nullable()
      .optional(),
    estimatedHours: z.number().min(0, 'Estimated hours must be >= 0').nullable().optional(),
    actualHours: z.number().min(0, 'Actual hours must be >= 0').nullable().optional(),
    version: z.number().int().min(1, 'Version is required'),
  })
  .refine((data) => Object.keys(data).some((key) => key !== 'version'), {
    message: 'At least one field to update must be provided',
  });

const taskSortField = z.enum(['createdAt', 'updatedAt', 'title', 'priority', 'dueDate']).optional();
const sortOrder = z.enum(['asc', 'desc']).optional();

export const taskListSchema = z.object({
  page: z.coerce.number().int().positive().default(1).optional(),
  limit: z.coerce.number().int().positive().max(100).default(10).optional(),
  status: z.nativeEnum(TaskStatus).optional(),
  priority: z.nativeEnum(TaskPriority).optional(),
  assigneeId: z.string().uuid().optional(),
  labelId: z.string().uuid().optional(),
  search: z.string().optional(),
  sort: taskSortField,
  order: sortOrder,
});

export type CreateTaskDto = z.infer<typeof createTaskSchema>;
export type UpdateTaskDto = z.infer<typeof updateTaskSchema>;
export type TaskListDto = z.infer<typeof taskListSchema>;
