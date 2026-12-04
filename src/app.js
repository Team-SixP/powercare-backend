// Builds the Express app without starting a server, so tests can import it.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yaml';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { AppError } from './lib/AppError.js';
import { apiLimiter } from './middleware/rateLimiters.js';
import { notFound } from './middleware/notFound.js';
import { errorHandler } from './middleware/errorHandler.js';
import { apiRouter } from './routes.js';

const openApiDoc = YAML.parse(
  readFileSync(new URL('./docs/openapi.yaml', import.meta.url), 'utf8'),
);
const REQUEST_ID_PATTERN = /^[\w-]{1,64}$/;

/** Reuses a safe incoming X-Request-Id or makes a new one, and echoes it on the response. */
function requestId(req, res) {
  const incoming = req.headers['x-request-id'];
  const id =
    typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
  res.setHeader('X-Request-Id', id);
  return id;
}

function logLevel(_req, res, err) {
  if (err || res.statusCode >= 500) return 'error';
  if (res.statusCode >= 400) return 'warn';
  return 'info';
}

function corsOptions(req, callback) {
  const origin = req.headers.origin;
  // No Origin header: curl, server-to-server or same-origin GETs. Our own origin: the docs page,
  // whose POSTs carry an Origin header too.
  const ownOrigin = `${req.protocol}://${req.get('host')}`;
  if (!origin || origin === ownOrigin || env.CORS_ORIGINS.includes(origin)) {
    return callback(null, { origin: true, credentials: true });
  }
  return callback(new AppError(403, 'CORS_NOT_ALLOWED', `Origin ${origin} is not allowed`));
}

// Runs in the browser on the docs page (swagger-ui-express copies its source there, so it
// can't use anything from this file). After a login on the page, its access token is used
// for every other call.
function useLoginToken(response) {
  const authPaths = ['/auth/login', '/auth/refresh', '/auth/set-password', '/auth/reset-password'];
  const token = response.ok && response.body?.data?.accessToken;
  if (token && authPaths.some((path) => new URL(response.url).pathname.endsWith(path))) {
    globalThis.ui.preauthorizeApiKey('bearerAuth', token);
  }
  return response;
}

const swaggerPageOptions = {
  customSiteTitle: 'PowerCare NG API',
  customCss: '.swagger-ui .topbar { display: none }',
  swaggerOptions: {
    docExpansion: 'none',
    filter: true,
    persistAuthorization: true,
    displayRequestDuration: true,
    tryItOutEnabled: true,
    defaultModelsExpandDepth: 0,
    withCredentials: true,
    responseInterceptor: useLoginToken,
  },
};

/** @returns {import('express').Express} */
export function buildApp() {
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY);

  app.use(
    pinoHttp({
      logger,
      genReqId: requestId,
      customLogLevel: logLevel,
      autoLogging: { ignore: (req) => req.url === '/api/v1/health' },
    }),
  );
  app.use(helmet());
  // credentials: the browser sends the refresh cookie cross-site (frontend and API on different hosts).
  app.use(cors(corsOptions));
  app.use(express.json({ limit: env.JSON_BODY_LIMIT }));
  app.use(cookieParser());

  // Raw spec for tools (mock servers, client generators).
  app.get('/api/docs.json', (_req, res) => res.json(openApiDoc));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiDoc, swaggerPageOptions));
  app.use('/api/v1', apiLimiter, apiRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
