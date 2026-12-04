// analytics routes: /api/v1/analytics (managers and admins).
import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './analytics.controller.js';
import { summaryQuery } from './analytics.schemas.js';

export const analyticsRouter = Router();

analyticsRouter.use(authenticate, requireRole('MANAGER', 'ADMIN'));

analyticsRouter.get('/summary', validate({ query: summaryQuery }), controller.getSummary);
