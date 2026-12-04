// notifications controller: thin handlers for notifications and the live-update stream.
import { AppError } from '../../lib/AppError.js';
import { REFRESH_COOKIE } from '../auth/auth.controller.js';
import { authenticateStream } from '../auth/auth.service.js';
import { getVisibleEstateIds } from '../properties/properties.service.js';
import * as notifications from './notifications.service.js';
import { openStream } from './realtime.js';

export async function listNotifications(req, res) {
  res.json(await notifications.listNotifications(req.user.id, req.validated.query));
}

export async function markRead(req, res) {
  await notifications.markRead(req.user.id, req.validated.params.notificationId);
  res.status(204).end();
}

export async function markAllRead(req, res) {
  await notifications.markAllRead(req.user.id);
  res.status(204).end();
}

export async function streamEvents(req, res) {
  const user = await authenticateStream(req.cookies?.[REFRESH_COOKIE]);
  if (user.role === 'RESIDENT') throw new AppError(403, 'FORBIDDEN', 'Staff only');
  const visibleEstateIds = await getVisibleEstateIds(user);
  const { estateId } = req.validated.query;
  if (estateId && visibleEstateIds && !visibleEstateIds.includes(estateId)) {
    throw new AppError(403, 'FORBIDDEN', 'You do not have access to this estate');
  }
  openStream(req, res, { user, estateIds: estateId ? [estateId] : visibleEstateIds });
}
