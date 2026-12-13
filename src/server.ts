import { app } from './app';
import { closeQueues } from './lib/queue';
import { prisma } from './lib/prisma';
import { closeRedis, connectRedis } from './lib/redis';
import { logger } from './shared/utils/logger/logger';
import { config } from './config/env';

// Graceful shutdown
const gracefulShutdown = async (signal: string) => {
  logger.info(`Received ${signal}. Shutting down gracefully...`);
  try {
    await closeQueues();
    await closeRedis();
    await prisma.$disconnect();
  } catch (error) {
    logger.error('Error during shutdown:', error);
  }
  process.exit(0);
};

process.on('uncaughtException', (error) => {
  logger.error('Uncaught Exception:', error);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled Rejection:', reason);
  process.exit(1);
});

process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => void gracefulShutdown('SIGINT'));

// Wrap startup in an async function: the project compiles to CommonJS under
// NodeNext, so top-level await is not allowed.
const start = async (): Promise<void> => {
  await connectRedis();

  const port = config.port;
  app.listen(port, () => {
    logger.info(`Server running on port ${port}`);
    logger.info(`Environment: ${config.env}`);
    logger.info(`API Version: v${config.apiVersion}`);
  });
};

void start();
