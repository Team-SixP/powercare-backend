// notificationsRouter is mounted at /api/v1/notifications, eventsRouter at /api/v1/events (SSE).
import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './notifications.controller.js';
import {
  eventsQuery,
  listNotificationsQuery,
  notificationIdParams,
} from './notifications.schemas.js';

export const notificationsRouter = Router();

notificationsRouter.use(authenticate);
notificationsRouter.get(
  '/',
  validate({ query: listNotificationsQuery }),
  controller.listNotifications,
);
notificationsRouter.post('/read-all', controller.markAllRead);
notificationsRouter.post(
  '/:notificationId/read',
  validate({ params: notificationIdParams }),
  controller.markRead,
);

// Authenticated with the refresh cookie inside the controller (EventSource can't send headers).
export const eventsRouter = Router();
eventsRouter.get('/', validate({ query: eventsQuery }), controller.streamEvents);
