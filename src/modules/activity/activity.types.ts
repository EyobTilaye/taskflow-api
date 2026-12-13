import { ActivityLog } from '@prisma/client';

export interface RecordActivityInput {
  organizationId: string;
  actorId: string;
  entityType: 'task' | 'project' | 'membership' | 'comment' | 'label' | 'webhook';
  entityId: string;
  action: string;
  metadata?: Record<string, unknown>;
}

export interface ActivityActor {
  id: string;
  name: string;
  email: string;
}

export interface ActivityResponse extends ActivityLog {
  actor: ActivityActor | null;
}

export interface ActivityListParams {
  page?: number;
  limit?: number;
  entityType?: string;
  entityId?: string;
  sort?: string;
  order?: 'asc' | 'desc';
}
