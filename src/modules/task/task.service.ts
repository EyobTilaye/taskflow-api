import { MembershipRole, TaskPriority, TaskStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import * as repository from './task.repository';
import * as activityRepository from '../activity/activity.repository';
import * as projectRepository from '../project/project.repository';
import * as organizationRepository from '../organization/organization.repository';
import { CreateTaskInput, TaskListParams, TaskResponse, UpdateTaskInput } from './task.type';
import { AuthorizationError, BadRequestError, NotFoundError } from '../../shared/types/errors';
import { PERMISSIONS, can } from '../../shared/auth/permissions';
import { logger } from '../../shared/utils/logger/logger';
import { PaginatedResponse } from '../../shared/types';
import { buildPaginatedResponse } from '../../shared/utils/pagination';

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

const sameDate = (a: Date | null, b: Date | null): boolean =>
  (a?.getTime() ?? null) === (b?.getTime() ?? null);

/**
 * Only meaningful diffs are audited: status, assignee, priority, due date.
 * Title/description edits are intentionally not recorded.
 */
const buildActivityEntries = (
  previous: {
    status: TaskStatus;
    assigneeId: string | null;
    priority: TaskPriority;
    dueDate: Date | null;
  },
  patch: Record<string, unknown>,
): { action: string; metadata: Record<string, unknown> }[] => {
  const entries: { action: string; metadata: Record<string, unknown> }[] = [];

  if (patch.status !== undefined && patch.status !== previous.status) {
    entries.push({
      action: 'task.status_changed',
      metadata: { from: previous.status, to: patch.status },
    });
  }
  if (patch.assigneeId !== undefined && patch.assigneeId !== previous.assigneeId) {
    entries.push({
      action: 'task.assigned',
      metadata: { from: previous.assigneeId, to: patch.assigneeId },
    });
  }
  if (patch.priority !== undefined && patch.priority !== previous.priority) {
    entries.push({
      action: 'task.priority_changed',
      metadata: { from: previous.priority, to: patch.priority },
    });
  }
  if (patch.dueDate !== undefined && !sameDate(previous.dueDate, (patch.dueDate as Date) ?? null)) {
    entries.push({
      action: 'task.due_date_changed',
      metadata: {
        from: previous.dueDate?.toISOString() ?? null,
        to: ((patch.dueDate as Date) ?? null)?.toISOString() ?? null,
      },
    });
  }

  return entries;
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
): Promise<PaginatedResponse<TaskResponse>> => {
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
    sort: params.sort,
    order: params.order,
  });

  return buildPaginatedResponse(tasks.map(toTaskResponse), total, page, limit);
};

export const updateTask = async (
  taskId: string,
  actor: { userId: string; role: MembershipRole },
  data: UpdateTaskInput,
): Promise<TaskResponse> => {
  const task = await repository.findByIdWithProject(taskId);
  if (!task || !task.project || task.project.deletedAt) {
    throw new NotFoundError('Task');
  }

  if (data.assigneeId !== undefined && data.assigneeId !== task.assigneeId) {
    if (!can(actor.role, PERMISSIONS.TASK_ASSIGN)) {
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
  const organizationId = task.project.organizationId;
  const entries = buildActivityEntries(task, patch);

  // Permission and transition checks happen above; inside the transaction the
  // conditional update and the audit rows commit or roll back together.
  const updated = await prisma.$transaction(async (tx) => {
    const row = await repository.updateWithVersion(tx, taskId, expectedVersion, patch as any);
    for (const entry of entries) {
      await activityRepository.record(tx, {
        organizationId,
        actorId: actor.userId,
        entityType: 'task',
        entityId: taskId,
        action: entry.action,
        metadata: entry.metadata,
      });
    }
    return row;
  });

  logger.info(`Task updated: ${updated.id}`, { taskId, changes: Object.keys(patch) });
  return toTaskResponse(updated);
};

export const deleteTask = async (taskId: string, actorId: string): Promise<void> => {
  const task = await repository.findByIdWithProject(taskId);
  if (!task || !task.project || task.project.deletedAt) {
    throw new NotFoundError('Task');
  }

  await prisma.$transaction(async (tx) => {
    const removed = await repository.softDeleteIfActive(tx, taskId);
    if (!removed) {
      throw new NotFoundError('Task');
    }
    await activityRepository.record(tx, {
      organizationId: task.project!.organizationId,
      actorId,
      entityType: 'task',
      entityId: taskId,
      action: 'task.deleted',
      metadata: { title: task.title },
    });
  });

  logger.info(`Task deleted: ${taskId}`, { taskId });
};
