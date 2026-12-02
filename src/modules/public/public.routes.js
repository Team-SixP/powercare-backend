// public routes: /api/v1/public (no login, stricter rate limit).
import { Router } from 'express';
import { publicLimiter } from '../../middleware/rateLimiters.js';
import { photoUpload } from '../../middleware/upload.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './public.controller.js';
import { createReportBody, qrTokenParams, trackBody } from './public.schemas.js';

export const publicRouter = Router();

// Static lists: not rate-limited beyond the general API limit.
publicRouter.get('/meta', controller.getMeta);

publicRouter.use(publicLimiter);
publicRouter.get('/qr/:qrToken', validate({ params: qrTokenParams }), controller.resolveQrCode);
publicRouter.post('/reports/track', validate({ body: trackBody }), controller.trackReport);
publicRouter.post(
  '/reports',
  photoUpload,
  validate({ body: createReportBody }),
  controller.createReport,
);
