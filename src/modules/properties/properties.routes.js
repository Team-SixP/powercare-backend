// properties routes: /api/v1/estates (more estate, building and unit routes come later).
import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './properties.controller.js';
import { estateIdParams } from './properties.schemas.js';

export const estatesRouter = Router();

estatesRouter.use(authenticate);

estatesRouter.get(
  '/:estateId/technicians',
  requireRole('MANAGER', 'ADMIN'),
  validate({ params: estateIdParams }),
  controller.listEstateTechnicians,
);
