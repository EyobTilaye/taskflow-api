import { Prisma, ProjectStatus } from '@prisma/client';

export interface Project {
  id: string;
  organizationId: string;
  name: string;
  key: string;
  description: string | null;
  status: ProjectStatus;
  startDate: Date | null;
  endDate: Date | null;
  settings: Prisma.JsonValue | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface CreateProjectInput {
  name: string;
  key?: string;  // Optional - auto-generated if not provided
  description?: string;
  startDate?: Date;
  endDate?: Date;
  settings?: Prisma.InputJsonValue;
}

export interface UpdateProjectInput {
  name?: string;
  key?: string;
  description?: string;
  status?: ProjectStatus;
  startDate?: Date;
  endDate?: Date;
  settings?: Prisma.InputJsonValue;
}

export interface ProjectResponse {
  id: string;
  organizationId: string;
  name: string;
  key: string;
  description: string | null;
  status: ProjectStatus;
  startDate: Date | null;
  endDate: Date | null;
  settings: Prisma.JsonValue | null;
  createdBy: string | null;
  taskCount?: number;
  memberCount?: number;
  taskCounts?: {
    todo: number;
    inProgress: number;
    inReview: number;
    done: number;
    cancelled: number;
  };
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectListParams {
  page?: number;
  limit?: number;
  status?: ProjectStatus;
  search?: string;
  sort?: string;
  order?: 'asc' | 'desc';
}