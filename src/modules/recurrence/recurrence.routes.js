// recurrence routes: /api/v1/recurrence-alerts (managers and admins).
import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './recurrence.controller.js';
import { alertIdParams, listAlertsQuery, updateAlertBody } from './recurrence.schemas.js';

export const recurrenceRouter = Router();

recurrenceRouter.use(authenticate, requireRole('MANAGER', 'ADMIN'));

recurrenceRouter.get('/', validate({ query: listAlertsQuery }), controller.listRecurrenceAlerts);
recurrenceRouter.patch(
  '/:alertId',
  validate({ params: alertIdParams, body: updateAlertBody }),
  controller.updateRecurrenceAlert,
);
