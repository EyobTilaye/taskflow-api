import { startTracing } from './tracing';

// First import in server.ts: must run before Express/pg/ioredis load.
startTracing('taskflow-api');
