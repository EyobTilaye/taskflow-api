import { TaskPriority, TaskStatus } from '@prisma/client';

export interface Task {
  id: string;
  projectId: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  creatorId: string;
  assigneeId: string | null;
  dueDate: Date | null;
  estimatedHours: number | null;
  actualHours: number | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface CreateTaskInput {
  title: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  assigneeId?: string | null;
  dueDate?: Date;
  estimatedHours?: number;
  actualHours?: number;
}

export interface UpdateTaskInput {
  title?: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  assigneeId?: string | null;
  dueDate?: Date | null;
  estimatedHours?: number | null;
  actualHours?: number | null;
  version: number;
}

export interface TaskListParams {
  page?: number;
  limit?: number;
  status?: TaskStatus;
  priority?: TaskPriority;
  assigneeId?: string;
  labelId?: string;
  search?: string;
  sort?: string;
  order?: 'asc' | 'desc';
}

export interface TaskResponse {
  id: string;
  projectId: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  creatorId: string;
  assigneeId: string | null;
  dueDate: Date | null;
  estimatedHours: number | null;
  actualHours: number | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  labels: { id: string; name: string; color: string }[];
  commentCount: number;
}
