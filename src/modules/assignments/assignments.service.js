// assignments service: technician jobs. A manager assigns a technician to an incident or a single
// report; the technician starts and marks it done; a manager confirms (target RESOLVED) or sends
// it back. Reassigning closes the previous job.
import { prisma } from '../../config/prisma.js';
import { AppError } from '../../lib/AppError.js';
import { toPageMeta, toSkipTake } from '../../lib/pagination.js';
import { formatIncidentRef } from '../../lib/references.js';
import { EVENTS, eventBus } from '../../events/eventBus.js';
import { moveIncidentStatus } from '../incidents/incidents.service.js';
import { canSeeEstate, estateFilter } from '../properties/properties.service.js';
import { moveReportStatus } from '../reports/reports.service.js';
import { assignmentInclude, stateFilter, toAssignmentResponse } from './assignments.format.js';

const notFound = (what = 'Job') => new AppError(404, 'NOT_FOUND', `${what} not found`);
const wrongState = (message) => new AppError(409, 'INVALID_JOB_STATE', message);
const notYours = () =>
  new AppError(403, 'FORBIDDEN', 'Only the technician assigned to this job can do this');

const jobEstateId = (job) => job.incident?.estateId ?? job.report.estateId;
const loadJob = (id) => prisma.assignment.findUnique({ where: { id }, include: assignmentInclude });

/** Actions only apply to the current job, not one replaced by a reassignment. */
function assertActive(job) {
  if (!job.isActive) throw wrongState('This job was reassigned to someone else');
}

/** A job the user may see: technicians their own, managers and admins by estate. */
async function findVisibleJob(user, assignmentId) {
  const job = await loadJob(assignmentId);
  if (!job) throw notFound();
  const visible =
    user.role === 'TECHNICIAN'
      ? job.technicianId === user.id
      : await canSeeEstate(user, jobEstateId(job));
  if (!visible) throw notFound();
  return job;
}

/** Tells the rest of the app (notifications, live updates, status board) about a change. */
function announce(job, action) {
  const estateId = jobEstateId(job);
  eventBus.emit(action === 'created' ? EVENTS.ASSIGNMENT_CREATED : EVENTS.ASSIGNMENT_UPDATED, {
    assignmentId: job.id,
    estateId,
    technicianId: job.technicianId,
    action,
  });
  if (job.incidentId) {
    eventBus.emit(EVENTS.INCIDENT_UPDATED, {
      incidentId: job.incidentId,
      estateId,
      created: false,
      typeChange: null,
      mergedIncidentIds: [],
    });
  }
}

/** Moves the job's incident or report one step, if it is at `from`. */
async function moveTarget(tx, job, from, to, by) {
  if (job.incidentId) {
    const incident = await tx.incident.findUnique({ where: { id: job.incidentId } });
    if (incident.status === from) await moveIncidentStatus(tx, incident, to, by);
  } else {
    const report = await tx.report.findUnique({ where: { id: job.reportId } });
    if (report.status === from) await moveReportStatus(tx, report, to, by);
  }
}

/** Compare-and-set on the job: only succeeds if it is still in the expected state. */
async function updateJobIf(tx, id, where, data, message) {
  const { count } = await tx.assignment.updateMany({
    where: { id, isActive: true, ...where },
    data,
  });
  if (count === 0) throw wrongState(message);
}

const respond = async (id) => toAssignmentResponse(await loadJob(id));

/**
 * A job as Assignment, for live updates. No access check: callers filter by user and estate.
 * @param {string} assignmentId
 */
export async function getAssignmentForEvent(assignmentId) {
  const job = await loadJob(assignmentId);
  return job && toAssignmentResponse(job);
}

/**
 * Assigns a technician to an incident or a single report (exactly one). The target moves to
 * ASSIGNED; an existing active job is closed (reassignment, with an optional reason) and its
 * technician is told.
 * @param {{ id: string, role: string }} user manager or admin
 * @param {{ incidentId?: string, reportId?: string, technicianId: string, note?: string,
 *   reassignReason?: string }} body
 * @throws {AppError} 404 NOT_FOUND, 409 REPORT_MANAGED_BY_INCIDENT, INVALID_STATUS_TRANSITION,
 *   TECHNICIAN_NOT_IN_ESTATE, TARGET_ALREADY_ASSIGNED
 */
export async function createAssignment(
  user,
  { incidentId, reportId, technicianId, note, reassignReason },
) {
  const kind = incidentId ? 'Incident' : 'Report';
  let target;
  if (incidentId) {
    target = await prisma.incident.findUnique({ where: { id: incidentId } });
  } else {
    target = await prisma.report.findUnique({
      where: { id: reportId },
      include: { incident: { select: { number: true } } },
    });
  }
  if (!target || !(await canSeeEstate(user, target.estateId))) throw notFound(kind);
  if (reportId && target.incidentId) {
    throw new AppError(
      409,
      'REPORT_MANAGED_BY_INCIDENT',
      `This report is part of ${formatIncidentRef(target.incident.number)}; assign the incident instead`,
    );
  }
  if (target.status === 'RESOLVED') {
    throw new AppError(
      409,
      'INVALID_STATUS_TRANSITION',
      `This ${kind.toLowerCase()} is already resolved`,
    );
  }
  const technician = await prisma.user.findFirst({
    where: {
      id: technicianId,
      role: 'TECHNICIAN',
      isActive: true,
      estateRoles: { some: { estateId: target.estateId } },
    },
    select: { id: true, fullName: true },
  });
  if (!technician) {
    throw new AppError(
      409,
      'TECHNICIAN_NOT_IN_ESTATE',
      'Choose an active technician linked to this estate',
    );
  }

  const key = incidentId ? { incidentId } : { reportId };
  const alreadyAssigned = () =>
    new AppError(
      409,
      'TARGET_ALREADY_ASSIGNED',
      `This ${kind.toLowerCase()} already has this technician`,
    );
  let job;
  let replaced = null;
  try {
    job = await prisma.$transaction(async (tx) => {
      const current = await tx.assignment.findFirst({ where: { ...key, isActive: true } });
      if (current?.technicianId === technicianId) throw alreadyAssigned();
      if (current) {
        replaced = await tx.assignment.update({
          where: { id: current.id },
          data: { isActive: false, reassignedAt: new Date(), reassignedReason: reassignReason },
        });
      }
      const created = await tx.assignment.create({
        data: { ...key, technicianId, assignedById: user.id, note },
      });
      await moveTarget(tx, created, 'REPORTED', 'ASSIGNED', {
        userId: user.id,
        note: `Assigned to ${technician.fullName}`,
      });
      return created;
    });
  } catch (err) {
    // Two managers assigning at the same moment: the partial unique index lets only one win.
    if (err.code === 'P2002') {
      throw new AppError(
        409,
        'TARGET_ALREADY_ASSIGNED',
        `This ${kind.toLowerCase()} was just assigned`,
      );
    }
    throw err;
  }
  const createdJob = await loadJob(job.id);
  if (replaced) announce(await loadJob(replaced.id), 'reassigned');
  announce(createdJob, 'created');
  return toAssignmentResponse(createdJob);
}

/**
 * The assigned technician starts work: the target moves to IN_PROGRESS.
 * @param {{ id: string, role: string }} user
 * @param {string} assignmentId
 * @param {{ note?: string }} body
 */
export async function startAssignment(user, assignmentId, { note } = {}) {
  const job = await findVisibleJob(user, assignmentId);
  if (job.technicianId !== user.id) throw notYours();
  assertActive(job);
  await prisma.$transaction(async (tx) => {
    await updateJobIf(
      tx,
      job.id,
      { startedAt: null },
      { startedAt: new Date() },
      'This job has already been started',
    );
    await moveTarget(tx, job, 'ASSIGNED', 'IN_PROGRESS', {
      userId: user.id,
      note: note ? `Started: ${note}` : 'Work started',
    });
  });
  announce(job, 'started');
  return respond(job.id);
}

/**
 * The assigned technician says the work is done. The job waits for a manager; the target stays
 * IN_PROGRESS (residents still see "In progress").
 * @param {{ id: string, role: string }} user
 * @param {string} assignmentId
 * @param {{ workDone: string }} body
 */
export async function completeAssignment(user, assignmentId, { workDone }) {
  const job = await findVisibleJob(user, assignmentId);
  if (job.technicianId !== user.id) throw notYours();
  assertActive(job);
  await updateJobIf(
    prisma,
    job.id,
    { startedAt: { not: null }, completedAt: null, confirmedAt: null },
    { completedAt: new Date(), workDone },
    job.startedAt ? 'This job is already waiting for confirmation' : 'Start the job first',
  );
  announce(job, 'completed');
  return respond(job.id);
}

/**
 * A manager confirms the fix: the job is CONFIRMED and the target (and an incident's reports)
 * becomes RESOLVED, which residents see.
 * @param {{ id: string, role: string }} user manager or admin
 * @param {string} assignmentId
 */
export async function confirmAssignment(user, assignmentId) {
  const job = await findVisibleJob(user, assignmentId);
  assertActive(job);
  await prisma.$transaction(async (tx) => {
    await updateJobIf(
      tx,
      job.id,
      { completedAt: { not: null }, confirmedAt: null },
      { confirmedAt: new Date(), confirmedById: user.id },
      'Only a job marked as done can be confirmed',
    );
    const by = { userId: user.id, note: `Fix confirmed (done by ${job.technician.fullName})` };
    await moveTarget(tx, job, 'ASSIGNED', 'IN_PROGRESS', { userId: user.id });
    await moveTarget(tx, job, 'IN_PROGRESS', 'RESOLVED', by);
  });
  announce(job, 'confirmed');
  return respond(job.id);
}

/**
 * A manager sends the job back to the technician with a reason. The job is IN_PROGRESS again.
 * @param {{ id: string, role: string }} user manager or admin
 * @param {string} assignmentId
 * @param {{ reason: string }} body
 */
export async function sendBackAssignment(user, assignmentId, { reason }) {
  const job = await findVisibleJob(user, assignmentId);
  assertActive(job);
  await updateJobIf(
    prisma,
    job.id,
    { completedAt: { not: null }, confirmedAt: null },
    { completedAt: null, sentBackReason: reason, sentBackAt: new Date() },
    'Only a job marked as done can be sent back',
  );
  announce(job, 'sent-back');
  return respond(job.id);
}

/**
 * Job details (technicians only their own).
 * @param {{ id: string, role: string }} user
 * @param {string} assignmentId
 */
export async function getAssignment(user, assignmentId) {
  return toAssignmentResponse(await findVisibleJob(user, assignmentId));
}

async function page(where, query) {
  const [rows, total] = await prisma.$transaction([
    prisma.assignment.findMany({
      where,
      include: assignmentInclude,
      orderBy: { assignedAt: 'desc' },
      ...toSkipTake(query),
    }),
    prisma.assignment.count({ where }),
  ]);
  return { data: rows.map(toAssignmentResponse), meta: toPageMeta(query, total) };
}

/**
 * Jobs in the estates the user may see (managers, admins).
 * @param {{ id: string, role: string }} user
 * @param {{ estateId?: string, technicianId?: string, state?: string, page: number, pageSize: number }} query
 */
export async function listAssignments(user, query) {
  const scope = await estateFilter(user, query.estateId);
  let estateCondition = {};
  if (scope.estateId) {
    estateCondition = {
      OR: [{ incident: { estateId: scope.estateId } }, { report: { estateId: scope.estateId } }],
    };
  }
  const technicianCondition = query.technicianId ? { technicianId: query.technicianId } : {};
  const where = { AND: [estateCondition, technicianCondition, stateFilter(query.state)] };
  return page(where, query);
}

/**
 * The technician's own jobs. By default the ones still open: not started, in progress or
 * waiting for the manager.
 * @param {{ id: string }} user
 * @param {{ state?: string, page: number, pageSize: number }} query
 */
export async function listMyAssignments(user, query) {
  const filter = query.state ? stateFilter(query.state) : { isActive: true, confirmedAt: null };
  return page({ technicianId: user.id, ...filter }, query);
}
