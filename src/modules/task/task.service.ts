import { MembershipRole, TaskPriority, TaskStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import * as repository from './task.repository';
import * as projectRepository from '../project/project.repository';
import * as organizationRepository from '../organization/organization.repository';
import { CreateTaskInput, TaskListParams, TaskResponse, UpdateTaskInput } from './task.type';
import { AuthorizationError, BadRequestError, NotFoundError } from '../../shared/types/errors';
import { PERMISSIONS, can } from '../../shared/auth/permissions';
import { logger } from '../../shared/utils/logger/logger';

const STATUS_TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  [TaskStatus.TODO]: [TaskStatus.IN_PROGRESS, TaskStatus.CANCELLED],
  [TaskStatus.IN_PROGRESS]: [TaskStatus.IN_REVIEW, TaskStatus.TODO, TaskStatus.CANCELLED],
  [TaskStatus.IN_REVIEW]: [TaskStatus.DONE, TaskStatus.IN_PROGRESS, TaskStatus.CANCELLED],
  [TaskStatus.DONE]: [TaskStatus.IN_PROGRESS, TaskStatus.TODO],
  [TaskStatus.CANCELLED]: [TaskStatus.TODO],
};

const toTaskResponse = (task: any): TaskResponse => {
  const { assignee, creator, project, ...rest } = task;
  return rest as TaskResponse;
};

const assertStatusTransition = (current: TaskStatus, next: TaskStatus) => {
  if (current === next) return;
  const allowed = STATUS_TRANSITIONS[current] ?? [];
  if (!allowed.includes(next)) {
    throw new BadRequestError(`Invalid status transition: ${current} -> ${next}`);
  }
};

const assertAssigneeIsMember = async (organizationId: string, assigneeId: string) => {
  const membership = await organizationRepository.getUserRole(assigneeId, organizationId);
  if (!membership) {
    throw new BadRequestError('Assignee must be a member of the organization');
  }
};

export const createTask = async (
  projectId: string,
  creatorId: string,
  data: CreateTaskInput,
): Promise<TaskResponse> => {
  const project = await projectRepository.findById(projectId);
  if (!project) {
    throw new NotFoundError('Project');
  }

  if (data.assigneeId) {
    await assertAssigneeIsMember(project.organizationId, data.assigneeId);
  }

  const task = await repository.create({
    projectId,
    creatorId,
    title: data.title,
    description: data.description ?? null,
    status: data.status ?? TaskStatus.TODO,
    priority: data.priority ?? TaskPriority.MEDIUM,
    assigneeId: data.assigneeId ?? null,
    dueDate: data.dueDate ?? null,
    estimatedHours: data.estimatedHours ?? null,
    actualHours: data.actualHours ?? null,
  } as any);

  logger.info(`Task created: ${task.title}`, { taskId: task.id, projectId, creatorId });
  return toTaskResponse(task);
};

export const getTaskById = async (taskId: string): Promise<TaskResponse> => {
  const task = await repository.findById(taskId);
  if (!task) {
    throw new NotFoundError('Task');
  }
  return toTaskResponse(task);
};

export const listTasks = async (
  projectId: string,
  params: TaskListParams,
): Promise<{
  tasks: TaskResponse[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> => {
  const project = await projectRepository.findById(projectId);
  if (!project) {
    throw new NotFoundError('Project');
  }

  const page = params.page || 1;
  const limit = Math.min(params.limit || 10, 100);
  const skip = (page - 1) * limit;

  const { tasks, total } = await repository.findByProject(projectId, {
    skip,
    take: limit,
    status: params.status,
    priority: params.priority,
    assigneeId: params.assigneeId,
    search: params.search,
  });

  return {
    tasks: tasks.map(toTaskResponse),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
};

export const updateTask = async (
  taskId: string,
  actorRole: MembershipRole,
  data: UpdateTaskInput,
): Promise<TaskResponse> => {
  const task = await repository.findByIdWithProject(taskId);
  if (!task || !task.project || task.project.deletedAt) {
    throw new NotFoundError('Task');
  }

  if (data.assigneeId !== undefined && data.assigneeId !== task.assigneeId) {
    if (!can(actorRole, PERMISSIONS.TASK_ASSIGN)) {
      throw new AuthorizationError('You do not have permission to assign tasks');
    }
    if (data.assigneeId !== null) {
      await assertAssigneeIsMember(task.project.organizationId, data.assigneeId);
    }
  }

  if (data.status !== undefined) {
    assertStatusTransition(task.status, data.status);
  }

  const { version: expectedVersion, ...patch } = data;
  const updated = await repository.updateWithVersion(prisma, taskId, expectedVersion, patch as any);
  logger.info(`Task updated: ${updated.id}`, { taskId, changes: Object.keys(patch) });
  return toTaskResponse(updated);
};

export const deleteTask = async (taskId: string): Promise<void> => {
  const task = await repository.findById(taskId);
  if (!task) {
    throw new NotFoundError('Task');
  }
  await repository.softDelete(taskId);
  logger.info(`Task deleted: ${taskId}`, { taskId });
};
