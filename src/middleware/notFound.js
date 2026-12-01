// Catches requests that matched no route and forwards a 404 to the error handler.
import { AppError } from '../lib/AppError.js';

export function notFound(req, _res, next) {
  next(new AppError(404, 'NOT_FOUND', `Route ${req.method} ${req.originalUrl} not found`));
}
