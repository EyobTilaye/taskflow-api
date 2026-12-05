import { ProjectStatus } from '@prisma/client';

export interface Project {
  id: string;
  organizationId: string;
  name: string;
  key: string;
  description: string | null;
  status: ProjectStatus;
  startDate: Date | null;
  endDate: Date | null;
  settings: any | null;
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
  settings?: any;
}

export interface UpdateProjectInput {
  name?: string;
  key?: string;
  description?: string;
  status?: ProjectStatus;
  startDate?: Date;
  endDate?: Date;
  settings?: any;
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
  settings: any | null;
  createdBy: string | null;
  taskCount?: number;
  memberCount?: number;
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