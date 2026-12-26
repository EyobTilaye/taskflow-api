import { MembershipRole, Task, TaskPriority, TaskStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import * as repository from './task.repository';
import * as activityRepository from '../activity/activity.repository';
import * as projectRepository from '../project/project.repository';
import * as organizationRepository from '../organization/organization.repository';
import * as labelRepository from '../label/label.repository';
import * as webhookRepository from '../webhook/webhook.repository';
import { CreateTaskInput, TaskListParams, TaskResponse, UpdateTaskInput } from './task.type';
import { AuthorizationError, BadRequestError, NotFoundError } from '../../shared/types/errors';
import { PERMISSIONS, can } from '../../shared/auth/permissions';
import { enqueueProjectMetrics } from '../../jobs/metrics.job';
import { enqueueWebhookOutbox } from '../../jobs/webhook.job';
import { invalidateProjectMetrics } from '../project/project.metrics';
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

interface TaskLabelRecord {
  label: { id: string; name: string; color: string };
}

interface TaskRecord extends Task {
  labels?: TaskLabelRecord[];
  _count?: { comments: number };
  assignee?: unknown;
  creator?: unknown;
  project?: unknown;
}

const toTaskResponse = (task: TaskRecord): TaskResponse => {
  const {
    assignee: _assignee,
    creator: _creator,
    project: _project,
    labels = [],
    _count,
    ...rest
  } = task;

  return {
    ...rest,
    labels: labels.map((taskLabel) => taskLabel.label),
    commentCount: _count?.comments ?? 0,
  };
};

const assertStatusTransition = (current: TaskStatus, next: TaskStatus) => {
  if (current === next) return;
  const allowed = STATUS_TRANSITIONS[current] ?? [];
  if (!allowed.includes(next)) {
    throw new BadRequestError(`Invalid status transition: ${current} -> ${next}`);
  }
};

const assertAssigneeIsMember = async (
  organizationId: string,
  assigneeId: string,
  db: Parameters<typeof organizationRepository.getUserRole>[2] = prisma,
) => {
  const membership = await organizationRepository.getUserRole(assigneeId, organizationId, db);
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
  });

  logger.info(`Task created: ${task.title}`, { taskId: task.id, projectId, creatorId });

  // Metrics are a cache: recompute in the background after the row committed.
  await invalidateProjectMetrics(projectId);
  await enqueueProjectMetrics(projectId);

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
    labelId: params.labelId,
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
  const result = await prisma.$transaction(async (tx) => {
    // Re-read the task, project and actor membership inside the transaction so
    // authorization, transition checks and the version guard all observe the
    // same committed state (no TOCTOU window against the middleware snapshot).
    const task = await repository.findByIdWithProject(taskId, tx);
    if (!task || !task.project || task.project.deletedAt) {
      throw new NotFoundError('Task');
    }

    const organizationId = task.project.organizationId;
    const membership = await organizationRepository.getUserRole(actor.userId, organizationId, tx);
    if (!membership) {
      // Removed mid-flight: same 404 as a foreign/missing resource.
      throw new NotFoundError('Task');
    }
    if (!can(membership.role, PERMISSIONS.TASK_UPDATE)) {
      throw new AuthorizationError('You do not have permission to perform this action');
    }

    if (data.assigneeId !== undefined && data.assigneeId !== task.assigneeId) {
      if (!can(membership.role, PERMISSIONS.TASK_ASSIGN)) {
        throw new AuthorizationError('You do not have permission to assign tasks');
      }
      if (data.assigneeId !== null) {
        await assertAssigneeIsMember(organizationId, data.assigneeId, tx);
      }
    }

    if (data.status !== undefined) {
      assertStatusTransition(task.status, data.status);
    }

    const { version: expectedVersion, ...patch } = data;
    const movedToDone = task.status !== TaskStatus.DONE && data.status === TaskStatus.DONE;
    const entries = buildActivityEntries(task, patch);

    const updated = await repository.updateWithVersion(tx, taskId, expectedVersion, patch);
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

    let outboxEventId: string | undefined;
    if (movedToDone) {
      const outboxEvent = await webhookRepository.createOutboxEvent(tx, {
        organizationId,
        event: 'task.done',
        payload: {
          event: 'task.done',
          organizationId,
          projectId: task.projectId,
          task: { id: taskId, title: updated.title },
          actorId: actor.userId,
          occurredAt: new Date().toISOString(),
        },
      });
      outboxEventId = outboxEvent.id;
    }

    return { updated, organizationId, projectId: task.projectId, outboxEventId };
  });

  const { updated, projectId, outboxEventId } = result;
  logger.info(`Task updated: ${updated.id}`, { taskId, changes: Object.keys(data) });

  // After commit only: an enqueue failure must not roll back a successful
  // update; the persisted outbox row is picked up by the worker sweeper.
  if (outboxEventId) {
    await enqueueWebhookOutbox(outboxEventId);
  }

  await invalidateProjectMetrics(projectId);
  await enqueueProjectMetrics(projectId);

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

  await invalidateProjectMetrics(task.projectId);
  await enqueueProjectMetrics(task.projectId);
};

const loadTaskInOrganization = async (taskId: string, organizationId: string) => {
  const task = await repository.findByIdWithProject(taskId);
  if (!task || !task.project || task.project.deletedAt) {
    throw new NotFoundError('Task');
  }
  if (task.project.organizationId !== organizationId) {
    throw new NotFoundError('Task');
  }
  return task;
};

const loadLabelInOrganization = async (labelId: string, organizationId: string) => {
  const label = await labelRepository.findById(labelId);
  if (!label || label.organizationId !== organizationId) {
    throw new NotFoundError('Label');
  }
  return label;
};

/**
 * Attaching is idempotent: the composite primary key guarantees a single link,
 * and audit is only written when the link is new. The label must belong to the
 * task's organization (cross-org labels are indistinguishable from unknown ids).
 */
export const attachLabel = async (
  taskId: string,
  labelId: string,
  organizationId: string,
  actorId: string,
): Promise<void> => {
  await loadTaskInOrganization(taskId, organizationId);
  await loadLabelInOrganization(labelId, organizationId);

  await prisma.$transaction(async (tx) => {
    const existing = await tx.taskLabel.findUnique({
      where: { taskId_labelId: { taskId, labelId } },
      select: { taskId: true },
    });

    await tx.taskLabel.upsert({
      where: { taskId_labelId: { taskId, labelId } },
      update: {},
      create: { taskId, labelId },
    });

    if (!existing) {
      await activityRepository.record(tx, {
        organizationId,
        actorId,
        entityType: 'task',
        entityId: taskId,
        action: 'task.label_added',
        metadata: { labelId },
      });
    }
  });

  logger.info(`Label attached: ${labelId}`, { taskId, labelId, actorId });
};

/**
 * Detaching a link that does not exist is a successful no-op, so retries and
 * concurrent deletes stay safe. Audit is written only when a row was removed.
 */
export const detachLabel = async (
  taskId: string,
  labelId: string,
  organizationId: string,
  actorId: string,
): Promise<void> => {
  await loadTaskInOrganization(taskId, organizationId);
  await loadLabelInOrganization(labelId, organizationId);

  await prisma.$transaction(async (tx) => {
    const result = await tx.taskLabel.deleteMany({ where: { taskId, labelId } });
    if (result.count === 0) return;

    await activityRepository.record(tx, {
      organizationId,
      actorId,
      entityType: 'task',
      entityId: taskId,
      action: 'task.label_removed',
      metadata: { labelId },
    });
  });

  logger.info(`Label detached: ${labelId}`, { taskId, labelId, actorId });
};
