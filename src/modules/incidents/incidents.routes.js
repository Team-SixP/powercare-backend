// incidents routes: /api/v1/incidents (staff; estate access is checked in the service).
import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './incidents.controller.js';
import {
  incidentIdParams,
  listIncidentsQuery,
  severityBody,
  statusBody,
  typeBody,
} from './incidents.schemas.js';

export const incidentsRouter = Router();

incidentsRouter.use(authenticate, requireRole('MANAGER', 'TECHNICIAN', 'ADMIN'));

incidentsRouter.get('/', validate({ query: listIncidentsQuery }), controller.listIncidents);
incidentsRouter.get('/:incidentId', validate({ params: incidentIdParams }), controller.getIncident);
incidentsRouter.patch(
  '/:incidentId/type',
  requireRole('MANAGER', 'ADMIN'),
  validate({ params: incidentIdParams, body: typeBody }),
  controller.overrideType,
);
incidentsRouter.patch(
  '/:incidentId/status',
  requireRole('MANAGER', 'ADMIN'),
  validate({ params: incidentIdParams, body: statusBody }),
  controller.updateStatus,
);
incidentsRouter.patch(
  '/:incidentId/severity',
  validate({ params: incidentIdParams, body: severityBody }),
  controller.confirmSeverity,
);
