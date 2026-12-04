// The /api/v1 router. Feature modules are mounted here as they are built.
import { Router } from 'express';
import { healthRouter } from './modules/health/health.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { publicRouter } from './modules/public/public.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { incidentsRouter } from './modules/incidents/incidents.routes.js';
import { assignmentsRouter } from './modules/assignments/assignments.routes.js';
import {
  buildingsRouter,
  estatesRouter,
  unitsRouter,
} from './modules/properties/properties.routes.js';
import { reportsRouter } from './modules/reports/reports.routes.js';
import { recurrenceRouter } from './modules/recurrence/recurrence.routes.js';
import { analyticsRouter } from './modules/analytics/analytics.routes.js';
import { eventsRouter, notificationsRouter } from './modules/notifications/notifications.routes.js';

export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/auth', authRouter);
apiRouter.use('/public', publicRouter);
apiRouter.use('/users', usersRouter);
apiRouter.use('/incidents', incidentsRouter);
apiRouter.use('/assignments', assignmentsRouter);
apiRouter.use('/estates', estatesRouter);
apiRouter.use('/buildings', buildingsRouter);
apiRouter.use('/units', unitsRouter);
apiRouter.use('/reports', reportsRouter);
apiRouter.use('/recurrence-alerts', recurrenceRouter);
apiRouter.use('/analytics', analyticsRouter);
apiRouter.use('/notifications', notificationsRouter);
apiRouter.use('/events', eventsRouter);
