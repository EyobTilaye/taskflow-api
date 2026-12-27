import { Queue } from 'bullmq';
import { createBullConnection } from './redis';

export const QUEUE_NAMES = {
  emails: 'emails',
  webhooks: 'webhooks',
  projectMetrics: 'project-metrics',
  maintenance: 'maintenance',
} as const;

const queues = new Map<string, Queue>();

export const getQueue = (name: string): Queue => {
  const existing = queues.get(name);
  if (existing) return existing;

  const queue = new Queue(name, {
    connection: createBullConnection(),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: 100,
      removeOnFail: 500,
    },
  });
  queues.set(name, queue);
  return queue;
};

export const closeQueues = async (): Promise<void> => {
  await Promise.all([...queues.values()].map((queue) => queue.close()));
  queues.clear();
};
