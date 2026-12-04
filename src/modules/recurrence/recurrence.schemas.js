// recurrence schemas: Zod schemas for recurrence alerts.
import { z } from 'zod';
import { ALERT_STATUSES, values } from '../../lib/choices.js';
import { pageQuery } from '../../lib/pagination.js';

export const alertIdParams = z.object({ alertId: z.uuid('must be a valid id') });

export const listAlertsQuery = z.object({
  estateId: z.uuid().optional(),
  status: z.enum(values(ALERT_STATUSES)).optional(),
  ...pageQuery,
});

export const updateAlertBody = z
  .object({
    status: z.enum(['ACKNOWLEDGED', 'INSPECTION_SCHEDULED', 'CLOSED']),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
