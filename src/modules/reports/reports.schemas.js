// reports schemas: Zod schemas for staff report listing, details, status and severity.
import { z } from 'zod';
import { FAULT_CATEGORIES, SEVERITIES, WORK_STATUSES, values } from '../../lib/choices.js';
import { pageQuery } from '../../lib/pagination.js';

const workStatus = z.enum(values(WORK_STATUSES));
const note = z.string().trim().max(500).optional();
const bool = z.enum(['true', 'false']).transform((text) => text === 'true');

/** "REPORTED,ASSIGNED" → ['REPORTED', 'ASSIGNED'], without blanks or repeats. */
function splitStatusList(text) {
  const statuses = text
    .split(',')
    .map((status) => status.trim())
    .filter(Boolean);
  return [...new Set(statuses)];
}

export const reportIdParams = z.object({ reportId: z.uuid('must be a valid id') });

export const listReportsQuery = z
  .object({
    estateId: z.uuid().optional(),
    buildingId: z.uuid().optional(),
    unitId: z.uuid().optional(),
    status: z.string().transform(splitStatusList).pipe(z.array(workStatus).min(1)).optional(),
    category: z.enum(values(FAULT_CATEGORIES)).optional(),
    dangerous: bool.optional(),
    incidentId: z.uuid().optional(),
    from: z.iso
      .datetime({ offset: true })
      .transform((isoDate) => new Date(isoDate))
      .optional(),
    to: z.iso
      .datetime({ offset: true })
      .transform((isoDate) => new Date(isoDate))
      .optional(),
    ...pageQuery,
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    message: 'from must be before to',
    path: ['from'],
  });

export const statusBody = z.object({ status: workStatus, note }).strict();
export const severityBody = z.object({ severity: z.enum(values(SEVERITIES)), note }).strict();
