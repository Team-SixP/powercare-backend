// reports service: how reports are shown to staff. Listing, details, status changes and severity
// confirmation come with the report endpoints.
import { prisma } from '../../config/prisma.js';
import { AppError } from '../../lib/AppError.js';
import { assertTransition } from '../../lib/statusMachine.js';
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
