// No login, so these get a stricter rate limit.
import { Router } from 'express';
import { publicLimiter, qrReportLimiter } from '../../middleware/rateLimiters.js';
import { photoUpload, uploadSlots } from '../../middleware/upload.js';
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
  uploadSlots,
  photoUpload,
  validate({ body: createReportBody }),
  qrReportLimiter,
  controller.createReport,
);
