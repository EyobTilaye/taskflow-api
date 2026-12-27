import { Prisma, Task, TaskPriority, TaskStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { NotFoundError, StaleVersionError } from '../../shared/types/errors';

type DbClient = Prisma.TransactionClient | typeof prisma;

const taskInclude = {
  assignee: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
  creator: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
  labels: {
    include: {
      label: { select: { id: true, name: true, color: true } },
    },
  },
  _count: {
    select: { comments: { where: { deletedAt: null } } },
  },
} satisfies Prisma.TaskInclude;

export const create = async (data: {
  projectId: string;
  creatorId: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId: string | null;
  dueDate: Date | null;
  estimatedHours: number | null;
  actualHours: number | null;
}): Promise<Task> => {
  return prisma.task.create({
    data,
    include: taskInclude,
  });
};

export const findById = async (id: string) => {
  return prisma.task.findFirst({
    where: { id, deletedAt: null },
    include: taskInclude,
  });
};

export const findByIdWithProject = async (id: string, db: DbClient = prisma) => {
  return db.task.findFirst({
    where: { id, deletedAt: null },
    include: {
      ...taskInclude,
      project: {
        select: {
          id: true,
          organizationId: true,
          deletedAt: true,
        },
      },
    },
  });
};

export const findByProject = async (
  projectId: string,
  params: {
    skip?: number;
    take?: number;
    status?: TaskStatus;
    priority?: TaskPriority;
    assigneeId?: string;
    labelId?: string;
    search?: string;
    sort?: string;
    order?: 'asc' | 'desc';
  },
) => {
  const where: Prisma.TaskWhereInput = {
    projectId,
    deletedAt: null,
  };

  if (params.status) where.status = params.status;
  if (params.priority) where.priority = params.priority;
  if (params.assigneeId) where.assigneeId = params.assigneeId;
  if (params.labelId) where.labels = { some: { labelId: params.labelId } };
  if (params.search) {
    where.OR = [
      { title: { contains: params.search, mode: 'insensitive' } },
      { description: { contains: params.search, mode: 'insensitive' } },
    ];
  }

  const direction = params.order ?? 'desc';
  let orderBy: Prisma.TaskOrderByWithRelationInput;
  switch (params.sort) {
    case 'updatedAt':
      orderBy = { updatedAt: direction };
      break;
    case 'title':
      orderBy = { title: direction };
      break;
    case 'priority':
      orderBy = { priority: direction };
      break;
    case 'dueDate':
      orderBy = { dueDate: direction };
      break;
    case 'createdAt':
      orderBy = { createdAt: direction };
      break;
    default:
      orderBy = { createdAt: 'desc' };
      break;
  }

  const [tasks, total] = await Promise.all([
    prisma.task.findMany({
      where,
      skip: params.skip || 0,
      take: params.take || 10,
      orderBy,
      include: taskInclude,
    }),
    prisma.task.count({ where }),
  ]);

  return { tasks, total };
};

export const updateWithVersion = async (
  db: DbClient,
  id: string,
  expectedVersion: number,
  data: Prisma.TaskUpdateInput,
): Promise<Task> => {
  const result = await db.task.updateMany({
    where: { id, version: expectedVersion, deletedAt: null },
    data: { ...data, version: { increment: 1 } },
  });

  if (result.count === 0) {
    const current = await db.task.findFirst({ where: { id }, select: { id: true, version: true, deletedAt: true } });
    if (!current || current.deletedAt) {
      throw new NotFoundError('Task');
    }
    throw new StaleVersionError(current.version);
  }

  const updated = await db.task.findFirst({
    where: { id, deletedAt: null },
    include: taskInclude,
  });

  if (!updated) {
    throw new NotFoundError('Task');
  }

  return updated;
};

export const softDeleteIfActive = async (db: DbClient, id: string): Promise<boolean> => {
  const result = await db.task.updateMany({
    where: { id, deletedAt: null },
    data: { deletedAt: new Date() },
  });
  return result.count > 0;
};
