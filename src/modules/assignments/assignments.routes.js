// assignments routes: /api/v1/assignments (technician jobs).
import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './assignments.controller.js';
import {
  assignmentIdParams,
  completeBody,
  createAssignmentBody,
  listAssignmentsQuery,
  myAssignmentsQuery,
  sendBackBody,
  startBody,
} from './assignments.schemas.js';

const managers = requireRole('MANAGER', 'ADMIN');
const technicians = requireRole('TECHNICIAN');
const params = { params: assignmentIdParams };

export const assignmentsRouter = Router();

assignmentsRouter.use(authenticate, requireRole('MANAGER', 'TECHNICIAN', 'ADMIN'));

assignmentsRouter.get(
  '/',
  managers,
  validate({ query: listAssignmentsQuery }),
  controller.listAssignments,
);
assignmentsRouter.post(
  '/',
  managers,
  validate({ body: createAssignmentBody }),
  controller.createAssignment,
);
assignmentsRouter.get(
  '/mine',
  technicians,
  validate({ query: myAssignmentsQuery }),
  controller.listMyAssignments,
);
assignmentsRouter.get('/:assignmentId', validate(params), controller.getAssignment);
assignmentsRouter.post(
  '/:assignmentId/start',
  technicians,
  validate({ ...params, body: startBody }),
  controller.startAssignment,
);
assignmentsRouter.post(
  '/:assignmentId/complete',
  technicians,
  validate({ ...params, body: completeBody }),
  controller.completeAssignment,
);
assignmentsRouter.post(
  '/:assignmentId/confirm',
  managers,
  validate(params),
  controller.confirmAssignment,
);
assignmentsRouter.post(
  '/:assignmentId/send-back',
  managers,
  validate({ ...params, body: sendBackBody }),
  controller.sendBackAssignment,
);
