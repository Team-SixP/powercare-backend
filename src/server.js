import http from 'node:http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { prisma } from './config/prisma.js';
import { buildApp } from './app.js';
import { drainEventHandlers, registerEventHandlers } from './events/register.js';
import { closeAllStreams } from './modules/notifications/realtime.js';
import { scheduleReportRecovery } from './modules/reports/reportFollowUp.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;
const DRAIN_TIMEOUT_MS = 5_000;

registerEventHandlers();
// Finishes report follow-ups that a restart or a failure cut off.
const stopRecovery = scheduleReportRecovery();

const server = http.createServer(buildApp());

server.on('error', (err) => {
  logger.fatal({ err }, 'HTTP server error');
  process.exit(1);
});

server.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'PowerCare NG API listening');
});

let shuttingDown = false;

async function shutdown(reason, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ reason }, 'Shutting down');

  const forceExit = setTimeout(() => {
    logger.error('Shutdown timed out, forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  try {
    stopRecovery();
    // Live-update streams never finish on their own; end them so the server can close.
    closeAllStreams();
    // Stop accepting connections and wait for in-flight requests to finish.
    await new Promise((resolve, reject) => {
      server.close((err) => {
        if (err && err.code !== 'ERR_SERVER_NOT_RUNNING') {
          reject(err);
        } else {
          resolve();
        }
      });
      server.closeIdleConnections();
    });
    // Let report handlers (grouping, AI triage, …) finish before closing the database.
    await drainEventHandlers(DRAIN_TIMEOUT_MS);
    await prisma.$disconnect();
    logger.info('Shutdown complete');
  } catch (err) {
    logger.error({ err }, 'Error during shutdown');
    exitCode = 1;
  }
  process.exit(exitCode);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (err) => {
  logger.fatal({ err }, 'Unhandled promise rejection');
  shutdown('unhandledRejection', 1);
});
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  shutdown('uncaughtException', 1);
});
