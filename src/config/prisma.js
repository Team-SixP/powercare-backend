// The single PrismaClient instance for the whole app. Only services import this.
// env.js is imported first and its DATABASE_URL passed explicitly: @prisma/client would otherwise
// load .env by itself on import, so tests (which use .env.test) could reach the dev database.
import { env } from './env.js';
import { PrismaClient } from '@prisma/client';
import { logger } from './logger.js';

// Prisma's warnings and errors go through pino so every log line stays structured JSON.
export const prisma = new PrismaClient({
  datasourceUrl: env.DATABASE_URL,
  log: [
    { emit: 'event', level: 'warn' },
    { emit: 'event', level: 'error' },
  ],
});

prisma.$on('warn', (event) => logger.warn({ target: event.target }, event.message));
prisma.$on('error', (event) => logger.error({ target: event.target }, event.message));
