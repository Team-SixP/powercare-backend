// incidents schemas: Zod schemas for incident listing, details, type override, status and severity.
import { z } from 'zod';
import { INCIDENT_TYPES, SEVERITIES, WORK_STATUSES, values } from '../../lib/choices.js';
import { pageQuery } from '../../lib/pagination.js';

const workStatus = z.enum(values(WORK_STATUSES));
const note = z.string().trim().max(500).optional();

export const incidentIdParams = z.object({ incidentId: z.uuid('must be a valid id') });

export const listIncidentsQuery = z.object({
  estateId: z.uuid().optional(),
  buildingId: z.uuid().optional(),
  // "REPORTED,ASSIGNED,IN_PROGRESS" → ['REPORTED', 'ASSIGNED', 'IN_PROGRESS']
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
  type: z.enum(values(INCIDENT_TYPES)).optional(),
  ...pageQuery,
});

export const typeBody = z.object({ type: z.enum(values(INCIDENT_TYPES)) }).strict();
export const statusBody = z.object({ status: workStatus, note }).strict();
export const severityBody = z.object({ severity: z.enum(values(SEVERITIES)), note }).strict();
