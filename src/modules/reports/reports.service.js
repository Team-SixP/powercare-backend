// reports service: what residents sent, as seen by staff: listing, details, status of single
// reports and the human-confirmed severity.
import { prisma } from '../../config/prisma.js';
import { AppError } from '../../lib/AppError.js';
import { assertTransition } from '../../lib/statusMachine.js';
import { toPageMeta, toSkipTake } from '../../lib/pagination.js';
import { EVENTS, eventBus } from '../../events/eventBus.js';
import { assignmentInclude, toAssignmentResponse } from '../assignments/assignments.format.js';
import { canSeeEstate, estateFilter } from '../properties/properties.service.js';
import { formatIncidentRef, formatReportRef } from '../../lib/references.js';

/** Prisma include for toReportSummary. */
export const reportSummaryInclude = {
  estate: { select: { name: true } },
  building: { select: { name: true } },
  unit: { select: { label: true } },
  incident: { select: { id: true, number: true } },
  triage: { select: { status: true, suggestedSeverity: true } },
  _count: { select: { photos: true } },
};

/**
 * The ReportSummary shape of the API. Never includes the reporter's phone or tracking code.
 * @param {object} r a report loaded with reportSummaryInclude
 */
export function toReportSummary(r) {
  return {
    id: r.id,
    reference: formatReportRef(r.number),
    category: r.category,
    description: r.description,
    status: r.status,
    channel: r.channel,
    location: {
      estateId: r.estateId,
      estateName: r.estate.name,
      buildingId: r.buildingId,
      buildingName: r.building.name,
      unitId: r.unitId,
      unitLabel: r.unit?.label ?? null,
    },
    isPotentiallyDangerous: r.isPotentiallyDangerous,
    keywordFlags: r.keywordFlags,
    confirmedSeverity: r.confirmedSeverity,
    triageStatus: r.triage?.status ?? 'PENDING',
    suggestedSeverity: r.triage?.status === 'COMPLETED' ? r.triage.suggestedSeverity : null,
    incident: r.incident
      ? { id: r.incident.id, reference: formatIncidentRef(r.incident.number) }
      : null,
    photoCount: r._count.photos,
    createdAt: r.createdAt,
    resolvedAt: r.resolvedAt,
  };
}

/**
 * A report as ReportSummary, for live updates. No access check: callers filter by estate.
 * @param {string} reportId
 */
export async function getReportSummary(reportId) {
  const r = await prisma.report.findUnique({
    where: { id: reportId },
    include: reportSummaryInclude,
  });
  return r && toReportSummary(r);
}

/**
 * Moves a single report one step (compare-and-set) and writes history. Run inside a transaction.
 * @param {import('@prisma/client').Prisma.TransactionClient} tx
 * @param {{ id: string, status: string }} report as read before the move
 * @param {string} status
 * @param {{ userId: string, note?: string }} by
 * @throws {AppError} 409 INVALID_STATUS_TRANSITION
 */
export async function moveReportStatus(tx, report, status, { userId, note }) {
  assertTransition(report.status, status);
  const { count } = await tx.report.updateMany({
    where: { id: report.id, status: report.status },
    data: { status, resolvedAt: status === 'RESOLVED' ? new Date() : null },
  });
  if (count === 0) {
    throw new AppError(
      409,
      'INVALID_STATUS_TRANSITION',
      'The status just changed; reload and try again',
    );
  }
  await tx.statusHistory.create({
    data: {
      reportId: report.id,
      fromStatus: report.status,
      toStatus: status,
      changedById: userId,
      note,
    },
  });
}

// ───────────────────────────── Staff endpoints ─────────────────────────────

const notFound = () => new AppError(404, 'NOT_FOUND', 'Report not found');
const person = { select: { id: true, fullName: true } };

/**
 * Reports the user may see, newest first.
 * @param {{ id: string, role: string }} user
 * @param {{ estateId?: string, buildingId?: string, unitId?: string, status?: string[],
 *   category?: string, dangerous?: boolean, incidentId?: string, from?: Date, to?: Date,
 *   page: number, pageSize: number }} query
 * @throws {AppError} 403 FORBIDDEN for an estate the user is not linked to
 */
export async function listReports(user, query) {
  const where = {
    ...(await estateFilter(user, query.estateId)),
    ...(query.buildingId && { buildingId: query.buildingId }),
    ...(query.unitId && { unitId: query.unitId }),
    ...(query.status && { status: { in: query.status } }),
    ...(query.category && { category: query.category }),
    ...(query.dangerous !== undefined && { isPotentiallyDangerous: query.dangerous }),
    ...(query.incidentId && { incidentId: query.incidentId }),
    ...((query.from || query.to) && {
      createdAt: { ...(query.from && { gte: query.from }), ...(query.to && { lte: query.to }) },
    }),
  };
  const [rows, total] = await prisma.$transaction([
    prisma.report.findMany({
      where,
      include: reportSummaryInclude,
      orderBy: [{ createdAt: 'desc' }, { number: 'desc' }],
      ...toSkipTake(query),
    }),
    prisma.report.count({ where }),
  ]);
  return { data: rows.map(toReportSummary), meta: toPageMeta(query, total) };
}

async function findVisible(user, reportId) {
  const report = await prisma.report.findUnique({
    where: { id: reportId },
    include: { incident: { select: { number: true } } },
  });
  if (!report || !(await canSeeEstate(user, report.estateId))) throw notFound();
  return report;
}

/**
 * Full report for staff: photos, the AI suggestion, the reporter's contact (if given), history
 * and jobs. The tracking code is never returned (only its hash is stored).
 * @param {{ id: string, role: string }} user
 * @param {string} reportId
 * @throws {AppError} 404 NOT_FOUND (also for another estate's report)
 */
export async function getReport(user, reportId) {
  await findVisible(user, reportId);
  const r = await prisma.report.findUnique({
    where: { id: reportId },
    include: {
      ...reportSummaryInclude,
      triage: true,
      photos: { orderBy: { createdAt: 'asc' } },
      severityConfirmedBy: person,
      statusHistory: { include: { changedBy: person }, orderBy: { createdAt: 'asc' } },
      assignments: { include: assignmentInclude, orderBy: { assignedAt: 'asc' } },
    },
  });
  const t = r.triage;
  return {
    ...toReportSummary(r),
    reporterName: r.reporterName,
    reporterPhone: r.reporterPhone,
    photos: r.photos.map((p) => ({
      id: p.id,
      url: p.url,
      mimeType: p.mimeType,
      sizeBytes: p.sizeBytes,
    })),
    triage: t && {
      status: t.status,
      suggestedCategory: t.suggestedCategory,
      suggestedSeverity: t.suggestedSeverity,
      dangerFlags: t.dangerFlags,
      confidence: t.confidence,
      modelVersion: t.modelVersion,
      completedAt: t.completedAt,
    },
    severityConfirmedBy: r.severityConfirmedBy,
    severityConfirmedAt: r.severityConfirmedAt,
    severityNote: r.severityNote,
    statusHistory: r.statusHistory.map((h) => ({
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      changedBy: h.changedBy,
      note: h.note,
      createdAt: h.createdAt,
    })),
    assignments: r.assignments.map(toAssignmentResponse),
  };
}

/**
 * Moves a single report one step. Reports inside an incident follow the incident instead.
 * @param {{ id: string, role: string }} user manager or admin
 * @param {string} reportId
 * @param {{ status: string, note?: string }} body
 * @throws {AppError} 409 REPORT_MANAGED_BY_INCIDENT, INVALID_STATUS_TRANSITION
 */
export async function updateReportStatus(user, reportId, { status, note }) {
  const report = await findVisible(user, reportId);
  if (report.incidentId) {
    throw new AppError(
      409,
      'REPORT_MANAGED_BY_INCIDENT',
      `This report is part of ${formatIncidentRef(report.incident.number)}; change the incident instead`,
    );
  }
  await prisma.$transaction((tx) =>
    moveReportStatus(tx, report, status, { userId: user.id, note }),
  );
  return getReport(user, reportId);
}

/**
 * A manager or technician confirms the severity: the human decision. The AI suggestion in
 * TriageResult is left untouched and never copied here.
 * @param {{ id: string, role: string }} user
 * @param {string} reportId
 * @param {{ severity: string, note?: string }} body
 */
export async function confirmReportSeverity(user, reportId, { severity, note }) {
  const report = await findVisible(user, reportId);
  await prisma.report.update({
    where: { id: reportId },
    data: {
      confirmedSeverity: severity,
      severityConfirmedById: user.id,
      severityConfirmedAt: new Date(),
      severityNote: note ?? null,
    },
  });
  if (report.incidentId) {
    eventBus.emit(EVENTS.INCIDENT_UPDATED, {
      incidentId: report.incidentId,
      estateId: report.estateId,
      created: false,
      typeChange: null,
      mergedIncidentIds: [],
    });
  }
  return getReport(user, reportId);
}
