import { config } from '../config/env';
import { getQueue, QUEUE_NAMES } from '../lib/queue';
import { logger } from '../shared/utils/logger/logger';
import { withJobContext, type JobContext } from '../shared/observability/job-context';

export interface ProjectMetricsJob {
  projectId: string;
  context?: JobContext;
}

/**
 * BullMQ rejects custom ids containing `:`, so the dedupe key must use another
 * separator. Kept here so producers and tests agree on the id.
 */
export const projectMetricsJobId = (projectId: string): string => `metrics-${projectId}`;

/**
 * Best-effort enqueue: metrics are a cache, so a queue outage must not fail the
 * task mutation that triggered the recalculation.
 */
export const enqueueProjectMetrics = async (projectId: string): Promise<void> => {
  if (!config.queue.enabled) return;
  try {
    await getQueue(QUEUE_NAMES.projectMetrics).add(
      'recalculate',
      withJobContext({ projectId } satisfies ProjectMetricsJob),
      { jobId: projectMetricsJobId(projectId) },
    );
  } catch (error) {
    logger.warn('Failed to enqueue project metrics', {
      message: (error as Error).message,
      projectId,
    });
  }
};
