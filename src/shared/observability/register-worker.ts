import { startTracing } from './tracing';

// First import in worker.ts: must run before pg/ioredis/BullMQ load.
startTracing('taskflow-worker');
