import './shared/observability/register-api';
import { app } from './app';
import { config } from './config/env';
import { closeServerGracefully } from './lib/graceful-shutdown';
import { closeQueues } from './lib/queue';
import { prisma } from './lib/prisma';
import { closeRedis, connectRedis } from './lib/redis';
import { setDraining } from './shared/observability/lifecycle';
import {
  captureException,
  initErrorTracking,
  shutdownErrorTracking,
} from './shared/observability/error-tracking';
import { shutdownTracing } from './shared/observability/tracing';
import { logger } from './shared/utils/logger/logger';

initErrorTracking();

let httpServer: ReturnType<typeof app.listen> | undefined;
let shuttingDown = false;

// Graceful shutdown: fail readiness, stop accepting connections, let in-flight
// requests finish within the budget, then close shared clients.
const gracefulShutdown = async (signal: string): Promise<void> => {
  if (shuttingDown) {
    logger.warn('Shutdown already in progress; ignoring duplicate signal', { signal });
    return;
  }
  shuttingDown = true;
  setDraining(true);
  logger.info(`Received ${signal}. Shutting down gracefully...`);

  try {
    if (httpServer) {
      const drained = await closeServerGracefully(httpServer, config.shutdown.timeoutMs);
      if (!drained) {
        logger.error('Graceful shutdown timed out; forcing exit', {
          timeoutMs: config.shutdown.timeoutMs,
        });
        httpServer.closeAllConnections();
        process.exit(1);
      }
    }
    await closeQueues();
    await closeRedis();
    await prisma.$disconnect();
    await Promise.all([shutdownTracing(), shutdownErrorTracking()]);
    logger.info('Graceful shutdown complete');
    process.exit(0);
  } catch (error) {
    logger.error('Error during shutdown:', error);
    captureException(error, { phase: 'shutdown' });
    await Promise.all([shutdownTracing(), shutdownErrorTracking()]);
    process.exit(1);
  }
};

process.on('uncaughtException', (error) => {
  logger.error('Uncaught Exception:', error);
  captureException(error, { phase: 'uncaughtException' });
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled Rejection:', reason);
  captureException(reason, { phase: 'unhandledRejection' });
  process.exit(1);
});

process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => void gracefulShutdown('SIGINT'));

// Wrap startup in an async function: the project compiles to CommonJS under
// NodeNext, so top-level await is not allowed.
const start = async (): Promise<void> => {
  await connectRedis();

  const port = config.port;
  httpServer = app.listen(port, () => {
    logger.info(`Server running on port ${port}`);
    logger.info(`Environment: ${config.env}`);
    logger.info(`API Version: v${config.apiVersion}`);
  });
  httpServer.on('error', (error) => {
    logger.error('HTTP server error', { message: error.message });
    captureException(error, { phase: 'http-server' });
    process.exit(1);
  });
};

void start();
