// Rate limiters. Errors go through the central handler so they use the standard error format.
import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';
import { AppError } from '../lib/AppError.js';

const onLimit = (_req, _res, next) =>
  next(new AppError(429, 'RATE_LIMITED', 'Too many requests, please try again later'));

const baseOptions = {
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: onLimit,
};

/** General limiter for everything under /api/v1. */
export const apiLimiter = rateLimit({ ...baseOptions, limit: env.RATE_LIMIT_MAX });

/** Login limiter: only failed attempts count, per IP. */
export const authLimiter = rateLimit({
  ...baseOptions,
  limit: env.AUTH_RATE_LIMIT_MAX,
  skipSuccessfulRequests: true,
});

/** Sending activation codes by email: a few per IP per window. */
export const codeSendLimiter = rateLimit({ ...baseOptions, limit: 5 });

/** Stricter limiter for the no-auth QR endpoints under /api/v1/public. */
export const publicLimiter = rateLimit({ ...baseOptions, limit: env.PUBLIC_RATE_LIMIT_MAX });
