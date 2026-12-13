import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Job } from 'bullmq';
import { TaskStatus } from '@prisma/client';
import { app } from '../../app';
import { config } from '../../config/env';
import { prisma } from '../../lib/prisma';
import { closeRedis, connectRedis, redis } from '../../lib/redis';
import {
  computeProjectMetrics,
  getProjectMetrics,
  invalidateProjectMetrics,
} from '../../modules/project/project.metrics';
import { enqueueProjectMetrics, projectMetricsJobId } from '../../jobs/metrics.job';
import { processMetricsJob } from '../../jobs/metrics.worker';
import { getQueue, QUEUE_NAMES } from '../../lib/queue';
import {
  assertTestDatabase,
  createOrganization,
  createProject,
  registerAndLogin,
  TestUser,
} from './helpers';

// This suite registers a couple of users; a local `.env` may set
// production-style auth limits.
process.env.RATE_LIMIT_REGISTER_MAX = '1000';
process.env.RATE_LIMIT_LOGIN_MAX = '1000';

const describeWithRedis = describe.skipIf(!process.env.REDIS_URL || !config.redis.enabled);

const metricsUrl = (projectId: string) => `/api/v1/projects/${projectId}/metrics`;
const metricsKey = (projectId: string) => `project:${projectId}:metrics`;
const metricsJob = (projectId: string): Job =>
  ({ name: 'recalculate', data: { projectId }, attemptsMade: 0 }) as unknown as Job;

const addTasks = async (
  projectId: string,
  creatorId: string,
  statuses: TaskStatus[],
): Promise<void> => {
  await prisma.task.createMany({
    data: statuses.map((status) => ({
      projectId,
      creatorId,
      title: `Metrics ${status}`,
      status,
    })),
  });
};

/**
 * Slice P3-11 acceptance: counts match the synchronous stats, the endpoint is
 * tenant-scoped, and the Redis cache is written, served, and invalidated. The
 * cache assertions are skipped without Redis; compute and the endpoint are not.
 */
describe('project metrics', () => {
  let owner: TestUser;
  let outsider: TestUser;
  const projectIds: string[] = [];

  const newProject = async (): Promise<string> => {
    const org = await createOrganization(owner.token, `Metrics Org ${Date.now()}`);
    const projectId = await createProject(owner.token, org, `Metrics Project ${Date.now()}`);
    projectIds.push(projectId);
    return projectId;
  };

  const clearMetricsKeys = async (): Promise<void> => {
    if (!config.redis.enabled) return;
    if (projectIds.length === 0) return;
    await redis.del(...projectIds.map(metricsKey));
  };

  beforeAll(async () => {
    assertTestDatabase();
    // The API entrypoint is not used in tests, so establish the lazy cache
    // connection explicitly before the first read/write.
    await connectRedis();
    owner = await registerAndLogin('Metrics Owner');
    outsider = await registerAndLogin('Metrics Outsider');
  });

  beforeEach(async () => {
    await clearMetricsKeys();
  });

  afterAll(async () => {
    await clearMetricsKeys();
    if (config.redis.enabled) await closeRedis();
  });

  it('computes counts, total, and completion rate from live tasks only', async () => {
    const projectId = await newProject();

    await addTasks(projectId, owner.id, [
      TaskStatus.TODO,
      TaskStatus.TODO,
      TaskStatus.IN_PROGRESS,
      TaskStatus.IN_REVIEW,
      TaskStatus.DONE,
      TaskStatus.DONE,
      TaskStatus.CANCELLED,
    ]);
    // Soft-deleted tasks are excluded from every count.
    await prisma.task.create({
      data: {
        projectId,
        creatorId: owner.id,
        title: 'Metrics deleted',
        status: TaskStatus.DONE,
        deletedAt: new Date(),
      },
    });

    const metrics = await computeProjectMetrics(projectId);

    expect(metrics.projectId).toBe(projectId);
    expect(metrics.total).toBe(7);
    expect(metrics.counts).toEqual({
      [TaskStatus.TODO]: 2,
      [TaskStatus.IN_PROGRESS]: 1,
      [TaskStatus.IN_REVIEW]: 1,
      [TaskStatus.DONE]: 2,
      [TaskStatus.CANCELLED]: 1,
    });
    expect(metrics.completionRate).toBeCloseTo(2 / 7);
    expect(Number.isNaN(Date.parse(metrics.updatedAt))).toBe(false);
  });

  it('returns metrics over GET /projects/:id/metrics with tenant isolation', async () => {
    const projectId = await newProject();
    await addTasks(projectId, owner.id, [TaskStatus.TODO, TaskStatus.DONE]);

    const res = await request(app)
      .get(metricsUrl(projectId))
      .set('authorization', `Bearer ${owner.token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      projectId,
      total: 2,
      counts: { [TaskStatus.TODO]: 1, [TaskStatus.DONE]: 1 },
      completionRate: 0.5,
    });
    expect(Object.keys(res.body.data).sort()).toEqual(
      ['completionRate', 'counts', 'projectId', 'total', 'updatedAt'].sort(),
    );

    // A non-member sees the same 404 as an unknown project.
    expect(
      (
        await request(app)
          .get(metricsUrl(projectId))
          .set('authorization', `Bearer ${outsider.token}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .get(metricsUrl('00000000-0000-0000-0000-000000000000'))
          .set('authorization', `Bearer ${owner.token}`)
      ).status,
    ).toBe(404);
  });

  describeWithRedis('redis cache', () => {
    it('serves the cached metrics until they are invalidated', async () => {
      const projectId = await newProject();
      await addTasks(projectId, owner.id, [TaskStatus.TODO]);

      const first = await getProjectMetrics(projectId);
      expect(first.total).toBe(1);

      const cached = await redis.get(metricsKey(projectId));
      expect(cached).not.toBeNull();
      expect(JSON.parse(cached!)).toMatchObject({ projectId, total: 1 });

      // The database moves on, but the cached counters still answer reads.
      await addTasks(projectId, owner.id, [TaskStatus.DONE]);
      expect((await getProjectMetrics(projectId)).total).toBe(1);

      await invalidateProjectMetrics(projectId);
      expect(await redis.get(metricsKey(projectId))).toBeNull();

      const recomputed = await getProjectMetrics(projectId);
      expect(recomputed.total).toBe(2);
      expect(recomputed.completionRate).toBe(0.5);
    });

    it('writes the cache key from the metrics worker', async () => {
      const projectId = await newProject();
      await addTasks(projectId, owner.id, [TaskStatus.TODO, TaskStatus.IN_PROGRESS]);

      await processMetricsJob(metricsJob(projectId));

      const cached = await redis.get(metricsKey(projectId));
      expect(cached).not.toBeNull();
      expect(JSON.parse(cached!)).toMatchObject({
        projectId,
        total: 2,
        counts: { [TaskStatus.TODO]: 1, [TaskStatus.IN_PROGRESS]: 1 },
        completionRate: 0,
      });
    });

    it.skipIf(!config.queue.enabled)(
      'enqueues a recalculation job with the dedupe id',
      async () => {
        const projectId = await newProject();
        const queue = getQueue(QUEUE_NAMES.projectMetrics);

        await enqueueProjectMetrics(projectId);
        // A second update in the same window reuses the pending job.
        await enqueueProjectMetrics(projectId);

        // Job ids with `:` are rejected by BullMQ, so this also guards the
        // producer from silently swallowing a broken id.
        const job = await queue.getJob(projectMetricsJobId(projectId));
        expect(job).toBeDefined();
        expect(job?.name).toBe('recalculate');
        expect(job?.data).toEqual({ projectId });
      },
    );

    it('drops the cache key when a project is hard deleted', async () => {
      const projectId = await newProject();
      await addTasks(projectId, owner.id, [TaskStatus.TODO]);

      await getProjectMetrics(projectId);
      expect(await redis.get(metricsKey(projectId))).not.toBeNull();

      const res = await request(app)
        .delete(`/api/v1/projects/${projectId}`)
        .set('authorization', `Bearer ${owner.token}`);
      expect(res.status).toBe(204);
      expect(await redis.get(metricsKey(projectId))).toBeNull();
    });
  });
});
