import { MembershipRole, Project, TaskStatus } from '@prisma/client';
import * as repository from './project.repository';
import * as projectMetrics from './project.metrics';
import * as organizationRepository from '../organization/organization.repository';
import { 
  CreateProjectInput, 
  UpdateProjectInput, 
  ProjectResponse,
  ProjectListParams 
} from './project.type';
import { AuthorizationError, NotFoundError } from '../../shared/types/errors';
import { PERMISSIONS, can, type Permission } from '../../shared/auth/permissions';
import { logger } from '../../shared/utils/logger/logger';
import { PaginatedResponse } from '../../shared/types';
import { buildPaginatedResponse } from '../../shared/utils/pagination';

interface ProjectMembership {
  role: MembershipRole;
}

/**
 * Single authorization decision for every project action (central RBAC).
 *
 * `permission === null` means the action only requires organization
 * membership (reads). Membership is resolved by the tenant middleware, and the
 * service re-checks the same permission map so a non-HTTP caller cannot bypass
 * authorization and the role matrix stays in one place.
 */
const authorizeProject = (
  membership: ProjectMembership | null | undefined,
  permission: Permission | null,
  message: string,
): void => {
  if (!membership) {
    throw new AuthorizationError(message);
  }
  if (permission !== null && !can(membership.role, permission)) {
    throw new AuthorizationError(message);
  }
};

// Helper to generate project key from name
const generateProjectKey = (name: string): string => {
  const words = name.split(' ');
  if (words.length === 1) {
    return words[0].substring(0, 4).toUpperCase();
  }
  // Take first letters of each word
  let key = words.map(word => word.charAt(0)).join('');
  key = key.substring(0, 4).toUpperCase();
  // If key is too short, pad with random letters
  while (key.length < 2) {
    key += String.fromCharCode(65 + Math.floor(Math.random() * 26));
  }
  return key;
};

type ProjectWithTaskSummary = Project & {
  tasks?: Array<{ id: string; status: TaskStatus }>;
  _count?: { tasks: number };
};

// Helper to format project response
const formatProjectResponse = (project: ProjectWithTaskSummary): ProjectResponse => {
  const { tasks, _count, ...projectData } = project;

  // Calculate task counts by status
  const taskCounts: Record<TaskStatus, number> = {
    [TaskStatus.TODO]: 0,
    [TaskStatus.IN_PROGRESS]: 0,
    [TaskStatus.IN_REVIEW]: 0,
    [TaskStatus.DONE]: 0,
    [TaskStatus.CANCELLED]: 0,
  };
  for (const task of tasks ?? []) {
    taskCounts[task.status] += 1;
  }

  return {
    ...projectData,
    taskCount: _count?.tasks || tasks?.length || 0,
    taskCounts: {
      todo: taskCounts[TaskStatus.TODO],
      inProgress: taskCounts[TaskStatus.IN_PROGRESS],
      inReview: taskCounts[TaskStatus.IN_REVIEW],
      done: taskCounts[TaskStatus.DONE],
      cancelled: taskCounts[TaskStatus.CANCELLED],
    },
  };
};

export const createProject = async (
  organizationId: string,
  userId: string,
  data: CreateProjectInput
): Promise<ProjectResponse> => {
  // Check if organization exists and user is a member
  const organization = await organizationRepository.findById(organizationId);
  if (!organization || organization.deletedAt) {
    throw new NotFoundError("Organization");
  }

  // Central RBAC: membership plus the project:create permission.
  const membership = await organizationRepository.getUserRole(userId, organizationId);
  authorizeProject(
    membership,
    PERMISSIONS.PROJECT_CREATE,
    "You don't have permission to create projects in this organization",
  );

  // Generate project key if not provided
  let key = data.key;
  if (!key) {
    key = generateProjectKey(data.name);
  }

  // Check if key is unique within the organization
  const existingProject = await repository.findByKey(key, organizationId);
  if (existingProject) {
    // If key exists, append random number
    let counter = 1;
    while (existingProject) {
      const newKey = `${key}${counter}`;
      const exists = await repository.findByKey(newKey, organizationId);
      if (!exists) {
        key = newKey;
        break;
      }
      counter++;
    }
  }

  const project = await repository.create({
    organizationId,
    name: data.name,
    key,
    description: data.description || null,
    startDate: data.startDate || null,
    endDate: data.endDate || null,
    settings: data.settings || {},
    createdBy: userId,
  });

  logger.info(`Project created: ${project.name} (${project.key}) in organization ${organizationId}`, {
    projectId: project.id,
    organizationId,
    userId,
  });

  return formatProjectResponse(project);
};

export const getProjectById = async (
  projectId: string,
  userId: string
): Promise<ProjectResponse> => {
  const project = await repository.findById(projectId);
  if (!project) {
    throw new NotFoundError("Project");
  }

  // Reads require membership only (no write permission).
  const membership = await organizationRepository.getUserRole(userId, project.organizationId);
  authorizeProject(membership, null, "You don't have access to this project");

  return formatProjectResponse(project);
};

export const listProjects = async (
  organizationId: string,
  userId: string,
  params: ProjectListParams
): Promise<PaginatedResponse<ProjectResponse>> => {
  // Reads require membership only (no write permission).
  const membership = await organizationRepository.getUserRole(userId, organizationId);
  authorizeProject(membership, null, "You don't have access to this organization");

  const page = params.page || 1;
  const limit = Math.min(params.limit || 10, 100);
  const skip = (page - 1) * limit;

  const { projects, total } = await repository.findByOrganization(organizationId, {
    skip,
    take: limit,
    status: params.status,
    search: params.search,
    sort: params.sort,
    order: params.order,
  });

  return buildPaginatedResponse(projects.map(formatProjectResponse), total, page, limit);
};

export const updateProject = async (
  projectId: string,
  userId: string,
  data: UpdateProjectInput
): Promise<ProjectResponse> => {
  const project = await repository.findById(projectId);
  if (!project) {
    throw new NotFoundError("Project");
  }

  const membership = await organizationRepository.getUserRole(userId, project.organizationId);
  authorizeProject(
    membership,
    PERMISSIONS.PROJECT_UPDATE,
    "You don't have permission to update this project",
  );

  // If name is being updated, check key uniqueness
  if (data.name && data.name !== project.name) {
    const newKey = generateProjectKey(data.name);
    const existing = await repository.findByKey(newKey, project.organizationId);
    if (existing && existing.id !== projectId) {
      // Key collision - try to resolve
      let counter = 1;
      let finalKey = newKey;
      while (existing && existing.id !== projectId) {
        const testKey = `${newKey}${counter}`;
        const testExisting = await repository.findByKey(testKey, project.organizationId);
        if (!testExisting) {
          finalKey = testKey;
          break;
        }
        counter++;
      }
      data.key = finalKey;
    } else {
      data.key = newKey;
    }
  }

  const updated = await repository.update(projectId, data);
  logger.info(`Project updated: ${updated.name} (${updated.key}) by user ${userId}`);
  return formatProjectResponse(updated);
};

export const archiveProject = async (
  projectId: string,
  userId: string
): Promise<void> => {
  const project = await repository.findById(projectId);
  if (!project) {
    throw new NotFoundError("Project");
  }

  const membership = await organizationRepository.getUserRole(userId, project.organizationId);
  authorizeProject(
    membership,
    PERMISSIONS.PROJECT_ARCHIVE,
    "You don't have permission to archive this project",
  );

  await repository.softDelete(projectId);
  logger.info(`Project archived: ${project.name} (${project.key}) by user ${userId}`);
};

export const restoreProject = async (
  projectId: string,
  userId: string
): Promise<ProjectResponse> => {
  const project = await repository.findByIdIncludingDeleted(projectId);
  if (!project) {
    throw new NotFoundError("Project");
  }

  // Restore is an update; the route gate uses PROJECT_UPDATE, so mirror it.
  const membership = await organizationRepository.getUserRole(userId, project.organizationId);
  authorizeProject(
    membership,
    PERMISSIONS.PROJECT_UPDATE,
    "You don't have permission to restore this project",
  );

  // Restoring an active project is a no-op; only an archived row is updated.
  const restored = project.deletedAt ? await repository.restore(projectId) : project;
  logger.info(`Project restored: ${restored.name} (${restored.key}) by user ${userId}`);
  return formatProjectResponse(restored);
};

export const deleteProject = async (
  projectId: string,
  userId: string
): Promise<void> => {
  const project = await repository.findByIdIncludingDeleted(projectId);
  if (!project) {
    throw new NotFoundError("Project");
  }

  const membership = await organizationRepository.getUserRole(userId, project.organizationId);
  authorizeProject(
    membership,
    PERMISSIONS.PROJECT_DELETE,
    "You don't have permission to delete this project",
  );

  await repository.hardDelete(projectId);
  await projectMetrics.invalidateProjectMetrics(project.id);
  logger.info(`Project permanently deleted: ${project.name} (${project.key}) by user ${userId}`);
};

/**
 * Read-only metrics: membership is re-checked here (reads need no write
 * permission), then the cached counters are returned; a miss recomputes.
 */
export const getProjectProgressMetrics = async (projectId: string, userId: string) => {
  const project = await repository.findById(projectId);
  if (!project) {
    throw new NotFoundError('Project');
  }

  const membership = await organizationRepository.getUserRole(userId, project.organizationId);
  authorizeProject(membership, null, "You don't have access to this project");

  return projectMetrics.getProjectMetrics(projectId);
};

export const getProjectStats = async (
  organizationId: string,
  userId: string
) => {
  // Reads require membership only (no write permission).
  const membership = await organizationRepository.getUserRole(userId, organizationId);
  authorizeProject(membership, null, "You don't have access to this organization");

  const stats = await repository.getProjectStats(organizationId);
  
  const result = {
    total: 0,
    active: 0,
    completed: 0,
    archived: 0,
  };

  stats.forEach((stat) => {
    result[stat.status.toLowerCase() as keyof typeof result] = stat._count.id;
    result.total += stat._count.id;
  });

  return result;
};