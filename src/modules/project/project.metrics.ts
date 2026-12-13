import { TaskStatus } from '@prisma/client';
import { config } from '../../config/env';
import { prisma } from '../../lib/prisma';
import { redis } from '../../lib/redis';
import { logger } from '../../shared/utils/logger/logger';

export interface ProjectMetrics {
  projectId: string;
  total: number;
  counts: Record<TaskStatus, number>;
  completionRate: number;
  updatedAt: string;
}

const metricsKey = (projectId: string): string => `project:${projectId}:metrics`;

const emptyCounts = (): Record<TaskStatus, number> => ({
  [TaskStatus.TODO]: 0,
  [TaskStatus.IN_PROGRESS]: 0,
  [TaskStatus.IN_REVIEW]: 0,
  [TaskStatus.DONE]: 0,
  [TaskStatus.CANCELLED]: 0,
});

/**
 * Source of truth for project progress. Soft-deleted tasks are excluded so the
 * counts match the synchronous project response.
 */
export const computeProjectMetrics = async (projectId: string): Promise<ProjectMetrics> => {
  const grouped = await prisma.task.groupBy({
    by: ['status'],
    where: { projectId, deletedAt: null },
    _count: { id: true },
  });

  const counts = emptyCounts();
  for (const row of grouped) {
    counts[row.status] = row._count.id;
  }
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);

  return {
    projectId,
    total,
    counts,
    completionRate: total === 0 ? 0 : counts[TaskStatus.DONE] / total,
    updatedAt: new Date().toISOString(),
  };
};

/**
 * Read-through cache. A Redis failure logs and falls back to Postgres; the
 * caller never sees a cache error.
 */
export const getProjectMetrics = async (projectId: string): Promise<ProjectMetrics> => {
  if (config.redis.enabled) {
    try {
      const cached = await redis.get(metricsKey(projectId));
      if (cached) return JSON.parse(cached) as ProjectMetrics;
    } catch (error) {
      logger.warn('Project metrics cache read failed', {
        message: (error as Error).message,
      });
    }
  }

  const metrics = await computeProjectMetrics(projectId);
  await cacheProjectMetrics(metrics);
  return metrics;
};

export const cacheProjectMetrics = async (metrics: ProjectMetrics): Promise<void> => {
  if (!config.redis.enabled) return;
  try {
    await redis.set(
      metricsKey(metrics.projectId),
      JSON.stringify(metrics),
      'EX',
      config.redis.projectMetricsTtlSeconds,
    );
  } catch (error) {
    logger.warn('Project metrics cache write failed', {
      message: (error as Error).message,
    });
  }
};

export const invalidateProjectMetrics = async (projectId: string): Promise<void> => {
  if (!config.redis.enabled) return;
  try {
    await redis.del(metricsKey(projectId));
  } catch (error) {
    logger.warn('Project metrics cache invalidation failed', {
      message: (error as Error).message,
    });
  }
};
