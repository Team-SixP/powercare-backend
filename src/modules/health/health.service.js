import { env } from '../../config/env.js';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../lib/AppError.js';

const DB_TIMEOUT_MS = 3000;

/**
 * Checks that the API is up and the database answers a trivial query.
 * Also reports the deployed commit so the deploy pipeline can tell when the new version is live.
 * @returns {Promise<{ status: 'ok', db: 'up', dbLatencyMs: number, uptimeSeconds: number, commit: string | null }>}
 * @throws {AppError} 503 DB_UNAVAILABLE when the database is unreachable or too slow
 */
export async function checkHealth() {
  const startedAt = performance.now();
  let timer;
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Database did not answer within ${DB_TIMEOUT_MS} ms`)),
          DB_TIMEOUT_MS,
        );
      }),
    ]);
  } catch (err) {
    logger.warn({ err }, 'Health check: database unreachable');
    throw new AppError(503, 'DB_UNAVAILABLE', 'Database is unreachable');
  } finally {
    clearTimeout(timer);
  }

  return {
    status: 'ok',
    db: 'up',
    dbLatencyMs: Math.round(performance.now() - startedAt),
    uptimeSeconds: Math.round(process.uptime()),
    commit: env.RENDER_GIT_COMMIT ?? null,
  };
}
