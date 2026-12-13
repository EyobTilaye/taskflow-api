import { config } from '../config/env';
import { getQueue, QUEUE_NAMES } from '../lib/queue';
import { logger } from '../shared/utils/logger/logger';

export interface ProjectMetricsJob {
  projectId: string;
}

/**
 * Best-effort enqueue: metrics are a cache, so a queue outage must not fail the
 * task mutation that triggered the recalculation.
 */
export const enqueueProjectMetrics = async (projectId: string): Promise<void> => {
  if (!config.queue.enabled) return;
  try {
    await getQueue(QUEUE_NAMES.projectMetrics).add(
      'recalculate',
      { projectId } satisfies ProjectMetricsJob,
      { jobId: `metrics:${projectId}` },
    );
  } catch (error) {
    logger.warn('Failed to enqueue project metrics', {
      message: (error as Error).message,
      projectId,
    });
  }
};
