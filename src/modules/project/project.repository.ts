import { prisma } from '../../lib/prisma';
import { Prisma, Project, ProjectStatus } from '@prisma/client';

export const create = async (data: {
  organizationId: string;
  name: string;
  key: string;
  description: string | null;
  startDate: Date | null;
  endDate: Date | null;
  settings: Prisma.InputJsonValue;
  createdBy: string;
}) => {
  return prisma.project.create({
    data: {
      organizationId: data.organizationId,
      name: data.name,
      key: data.key,
      description: data.description,
      startDate: data.startDate,
      endDate: data.endDate,
      settings: data.settings,
      createdBy: data.createdBy,
    },
    include: {
      organization: {
        select: {
          id: true,
          name: true,
          slug: true,
        },
      },
    },
  });
};

export const findById = async (id: string) => {
  return prisma.project.findUnique({
    where: { id, deletedAt: null },
    include: {
      organization: {
        select: {
          id: true,
          name: true,
          slug: true,
        },
      },
      tasks: {
        where: { deletedAt: null },
        select: {
          id: true,
          status: true,
        },
      },
    },
  });
};

/**
 * Resolves a project even when it has been archived (soft-deleted). Used by
 * restore and permanent-delete routes, which must be able to see the row they
 * are about to transition or remove.
 */
export const findByIdIncludingDeleted = async (id: string) => {
  return prisma.project.findUnique({
    where: { id },
    include: {
      organization: {
        select: {
          id: true,
          name: true,
          slug: true,
        },
      },
      tasks: {
        where: { deletedAt: null },
        select: {
          id: true,
          status: true,
        },
      },
    },
  });
};

export const findByKey = async (key: string, organizationId: string) => {
  return prisma.project.findFirst({
    where: {
      key,
      organizationId,
      deletedAt: null,
    },
  });
};

export const findByOrganization = async (
  organizationId: string,
  params: {
    skip?: number;
    take?: number;
    status?: ProjectStatus;
    search?: string;
    sort?: string;
    order?: 'asc' | 'desc';
  }
) => {
  const where: Prisma.ProjectWhereInput = {
    organizationId,
    deletedAt: null,
  };

  if (params.status) {
    where.status = params.status;
  }

  if (params.search) {
    where.OR = [
      { name: { contains: params.search, mode: 'insensitive' } },
      { key: { contains: params.search, mode: 'insensitive' } },
      { description: { contains: params.search, mode: 'insensitive' } },
    ];
  }

  const order = params.order ?? 'desc';
  let orderBy: Prisma.ProjectOrderByWithRelationInput;
  switch (params.sort) {
    case 'updatedAt':
      orderBy = { updatedAt: order };
      break;
    case 'name':
      orderBy = { name: order };
      break;
    case 'key':
      orderBy = { key: order };
      break;
    case 'status':
      orderBy = { status: order };
      break;
    case 'createdAt':
      orderBy = { createdAt: order };
      break;
    default:
      orderBy = { createdAt: 'desc' };
      break;
  }

  const [projects, total] = await Promise.all([
    prisma.project.findMany({
      where,
      skip: params.skip || 0,
      take: params.take || 10,
      orderBy,
      include: {
        tasks: {
          where: { deletedAt: null },
          select: {
            id: true,
            status: true,
          },
        },
        _count: {
          select: {
            tasks: {
              where: { deletedAt: null },
            },
          },
        },
      },
    }),
    prisma.project.count({ where }),
  ]);

  return { projects, total };
};

export const update = async (id: string, data: Prisma.ProjectUpdateInput): Promise<Project> => {
  return prisma.project.update({
    where: { id },
    data,
    include: {
      organization: {
        select: {
          id: true,
          name: true,
          slug: true,
        },
      },
    },
  });
};

export const softDelete = async (id: string): Promise<Project> => {
  return prisma.project.update({
    where: { id },
    data: { deletedAt: new Date(), status: ProjectStatus.ARCHIVED },
  });
};

export const restore = async (id: string): Promise<Project> => {
  return prisma.project.update({
    where: { id },
    data: { deletedAt: null, status: ProjectStatus.ACTIVE },
  });
};

export const hardDelete = async (id: string): Promise<Project> => {
  return prisma.project.delete({ where: { id } });
};

export const countByOrganization = async (organizationId: string): Promise<number> => {
  return prisma.project.count({
    where: {
      organizationId,
      deletedAt: null,
    },
  });
};

/** Task counts by status for one project; soft-deleted tasks are excluded. */
export const getTaskStatusCounts = async (projectId: string) => {
  return prisma.task.groupBy({
    by: ['status'],
    where: { projectId, deletedAt: null },
    _count: { id: true },
  });
};

export const getProjectStats = async (organizationId: string) => {
  return prisma.project.groupBy({
    by: ['status'],
    where: {
      organizationId,
      deletedAt: null,
    },
    _count: {
      id: true,
    },
  });
};