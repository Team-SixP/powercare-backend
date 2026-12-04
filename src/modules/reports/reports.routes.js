// reports routes: /api/v1/reports (staff; estate access is checked in the service).
import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './reports.controller.js';
import { listReportsQuery, reportIdParams, severityBody, statusBody } from './reports.schemas.js';

export const reportsRouter = Router();

reportsRouter.use(authenticate, requireRole('MANAGER', 'TECHNICIAN', 'ADMIN'));

reportsRouter.get('/', validate({ query: listReportsQuery }), controller.listReports);
reportsRouter.get('/:reportId', validate({ params: reportIdParams }), controller.getReport);
reportsRouter.patch(
  '/:reportId/status',
  requireRole('MANAGER', 'ADMIN'),
  validate({ params: reportIdParams, body: statusBody }),
  controller.updateReportStatus,
);
reportsRouter.patch(
  '/:reportId/severity',
  validate({ params: reportIdParams, body: severityBody }),
  controller.confirmReportSeverity,
);
