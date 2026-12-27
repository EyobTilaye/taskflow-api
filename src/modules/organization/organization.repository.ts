import { prisma } from '../../lib/prisma';
import { MembershipRole, Organization, Prisma } from '@prisma/client';

type DbClient = Prisma.TransactionClient | typeof prisma;


export const create = async (data: {
  name: string,
  slug: string,
  description: string | null,
  logoUrl: string | null,
})=>{
  const result = prisma.organization.create({data}); 
  return result;
}


export const findById = async (id: string) =>{
  return prisma.organization.findUnique({
    where: {id, deletedAt: null},
    include: {
      memberships: {
        include: {
          user: {
            select:{
              id: true,
              name: true,
              email: true,
              avatar: true
            },
          },
        },
      },
    },
  });
}

export const findBySlug = async(slug: string) =>{
  return prisma.organization.findUnique({
    where: {slug, deletedAt: null}
  });
};


// to add member 
export const addMember = async(
  db: DbClient,
  data: {
    organizationId: string;
    userId: string;
    role: MembershipRole;
    invitedBy?: string
  }
) =>{
  return db.membership.create({
    data: {
      userId: data.userId,
      organizationId : data.organizationId,
      role: data.role,
      invitedBy: data.invitedBy
    },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          avatar: true,
        },
      },
    },
  })

};

export const getUserRole = async(
  userId: string,
  organizationId: string,
  db: DbClient = prisma,
) =>{
  return db.membership.findUnique({
    where: {
        userId_organizationId: {
          userId,
          organizationId,
        },
      },
  });
};


export const update = async(id: string, data: Partial<Organization>): Promise<Organization> =>{
  return prisma.organization.update({
    where: {id},
    data
  })
}


export const findByUserId = async (userId: string, sort?: string, order?: 'asc' | 'desc') => {
  const direction = order ?? 'desc';
  let orderBy: Prisma.OrganizationOrderByWithRelationInput;
  switch (sort) {
    case 'updatedAt':
      orderBy = { updatedAt: direction };
      break;
    case 'name':
      orderBy = { name: direction };
      break;
    case 'slug':
      orderBy = { slug: direction };
      break;
    case 'createdAt':
      orderBy = { createdAt: direction };
      break;
    default:
      orderBy = { createdAt: 'desc' };
      break;
  }

  return prisma.organization.findMany({
    where: {
      memberships: {
        some: {
          userId
        }
      },
      deletedAt: null
    },
    orderBy
  });
};

export const getMembers = async (organizationId: string, sort?: string, order?: 'asc' | 'desc') => {
  const direction = order ?? 'desc';
  let orderBy: Prisma.MembershipOrderByWithRelationInput;
  switch (sort) {
    case 'role':
      orderBy = { role: direction };
      break;
    case 'createdAt':
      orderBy = { createdAt: direction };
      break;
    case 'updatedAt':
      orderBy = { updatedAt: direction };
      break;
    case 'joinedAt':
      orderBy = { joinedAt: direction };
      break;
    default:
      orderBy = { joinedAt: 'desc' };
      break;
  }

  return prisma.membership.findMany({
    where: { organizationId },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          avatar: true,
        },
      },
    },
    orderBy,
  });
};

export const updateMemberRole = async (
  db: DbClient,
  userId: string,
  organizationId: string,
  role: MembershipRole
) => {
  return db.membership.update({
    where: {
      userId_organizationId: {
        userId,
        organizationId,
      },
    },
    data: { role },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          avatar: true,
        },
      },
    },
  });
};

export const removeMember = async (db: DbClient, userId: string, organizationId: string) => {
  return db.membership.delete({
    where: {
      userId_organizationId: {
        userId,
        organizationId,
      },
    },
  });
};

export const isMember = async (userId: string, organizationId: string) => {
  const membership = await getUserRole(userId, organizationId);
  return !!membership;
};