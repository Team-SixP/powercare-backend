// assignments schemas: Zod schemas for technician jobs.
import { z } from 'zod';
import { pageQuery } from '../../lib/pagination.js';

const note = z.string().trim().max(500).optional();
const state = z.enum([
  'ASSIGNED',
  'IN_PROGRESS',
  'AWAITING_CONFIRMATION',
  'CONFIRMED',
  'REASSIGNED',
]);

export const assignmentIdParams = z.object({ assignmentId: z.uuid('must be a valid id') });

export const createAssignmentBody = z
  .object({
    incidentId: z.uuid().optional(),
    reportId: z.uuid().optional(),
    technicianId: z.uuid(),
    note,
    // Only used when the target already has a job: why it is being moved to someone else.
    reassignReason: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine((body) => Boolean(body.incidentId) !== Boolean(body.reportId), {
    message: 'give either incidentId or reportId, not both',
    path: ['incidentId'],
  });

export const listAssignmentsQuery = z.object({
  estateId: z.uuid().optional(),
  technicianId: z.uuid().optional(),
  state: state.optional(),
  ...pageQuery,
});

export const myAssignmentsQuery = z.object({ state: state.optional(), ...pageQuery });

export const startBody = z.object({ note }).strict();
export const completeBody = z.object({ workDone: z.string().trim().min(5).max(2000) }).strict();
export const sendBackBody = z.object({ reason: z.string().trim().min(5).max(1000) }).strict();
