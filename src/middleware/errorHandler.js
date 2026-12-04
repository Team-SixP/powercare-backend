// Central error handler: every error leaves the API as { error: { code, message, details? } }.
import { ZodError } from 'zod';
import { AppError } from '../lib/AppError.js';

/**
 * @param {unknown} err
 * @returns {{ status: number, code: string, message: string, details?: unknown }}
 */
function toErrorResponse(err) {
  if (err instanceof AppError) {
    return { status: err.status, code: err.code, message: err.message, details: err.details };
  }
  if (err instanceof ZodError) {
    return {
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: err.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    };
  }
  // Errors raised by express.json()
  if (err?.type === 'entity.parse.failed') {
    return { status: 400, code: 'INVALID_JSON', message: 'Request body is not valid JSON' };
  }
  if (err?.type === 'entity.too.large') {
    return { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', message: 'Something went wrong' };
}

// Express recognises error handlers by their four arguments, so next must stay.
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  const { status, code, message, details } = toErrorResponse(err);
  if (status >= 500) {
    req.log?.error({ err }, 'Unhandled error');
  }

  const error = { code, message };
  if (details !== undefined) error.details = details;
  res.status(status).json({ error });
}
