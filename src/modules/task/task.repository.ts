import { Prisma, Task, TaskPriority, TaskStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma';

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

export const findByIdWithProject = async (id: string) => {
  return prisma.task.findFirst({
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
    search?: string;
  },
) => {
  const where: Prisma.TaskWhereInput = {
    projectId,
    deletedAt: null,
  };

  if (params.status) where.status = params.status;
  if (params.priority) where.priority = params.priority;
  if (params.assigneeId) where.assigneeId = params.assigneeId;
  if (params.search) {
    where.OR = [
      { title: { contains: params.search, mode: 'insensitive' } },
      { description: { contains: params.search, mode: 'insensitive' } },
    ];
  }

  const [tasks, total] = await Promise.all([
    prisma.task.findMany({
      where,
      skip: params.skip || 0,
      take: params.take || 10,
      orderBy: { createdAt: 'desc' },
      include: taskInclude,
    }),
    prisma.task.count({ where }),
  ]);

  return { tasks, total };
};

export const update = async (id: string, data: Prisma.TaskUpdateInput): Promise<Task> => {
  return prisma.task.update({
    where: { id },
    data,
    include: taskInclude,
  });
};

export const softDelete = async (id: string): Promise<Task> => {
  return prisma.task.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
};
