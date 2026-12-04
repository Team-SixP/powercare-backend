// notifications schemas: Zod schemas for notifications and the live-update stream.
import { z } from 'zod';
import { pageQuery } from '../../lib/pagination.js';

export const listNotificationsQuery = z.object({
  unread: z
    .enum(['true', 'false'])
    .transform((unread) => unread === 'true')
    .optional(),
  ...pageQuery,
});

export const notificationIdParams = z.object({ notificationId: z.uuid('must be a valid id') });

export const eventsQuery = z.object({ estateId: z.uuid().optional() });
