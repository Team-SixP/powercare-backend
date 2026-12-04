// reports schemas: Zod schemas for staff report listing, details, status and severity.
import { z } from 'zod';
import { FAULT_CATEGORIES, SEVERITIES, WORK_STATUSES, values } from '../../lib/choices.js';
import { pageQuery } from '../../lib/pagination.js';

const workStatus = z.enum(values(WORK_STATUSES));
const note = z.string().trim().max(500).optional();
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

export const reportIdParams = z.object({ reportId: z.uuid('must be a valid id') });

export const listReportsQuery = z
  .object({
    estateId: z.uuid().optional(),
    buildingId: z.uuid().optional(),
    unitId: z.uuid().optional(),
    // "REPORTED,ASSIGNED" → ['REPORTED', 'ASSIGNED']
    status: z
      .string()
      .transform((v) => [
        ...new Set(
          v
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      ])
      .pipe(z.array(workStatus).min(1))
      .optional(),
    category: z.enum(values(FAULT_CATEGORIES)).optional(),
    dangerous: bool.optional(),
    incidentId: z.uuid().optional(),
    from: z.iso
      .datetime({ offset: true })
      .transform((v) => new Date(v))
      .optional(),
    to: z.iso
      .datetime({ offset: true })
      .transform((v) => new Date(v))
      .optional(),
    ...pageQuery,
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    message: 'from must be before to',
    path: ['from'],
  });

export const statusBody = z.object({ status: workStatus, note }).strict();
export const severityBody = z.object({ severity: z.enum(values(SEVERITIES)), note }).strict();
