// recurrence service: detects flats whose same fault keeps coming back (report.created handler),
// and lets managers work through the alerts.
import { prisma } from '../../config/prisma.js';
import { AppError } from '../../lib/AppError.js';
import { toPageMeta, toSkipTake } from '../../lib/pagination.js';
import { EVENTS, eventBus } from '../../events/eventBus.js';
import { runExclusive } from '../../lib/keyedQueue.js';
import { canSeeEstate, estateFilter, getEstateSettings } from '../properties/properties.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 };

/**
 * report.created handler: counts the flat's reports in the same category within
 * recurrenceWindowDays. At or above recurrenceThreshold it creates an OPEN alert, or updates
 * the flat's active (not CLOSED) alert for that category, so there is never more than one.
 * Common-area reports (no flat) are skipped.
 * @param {string} reportId
 * @returns {Promise<null | { alertId: string, estateId: string, unitId: string, category: string,
 *   occurrenceCount: number, created: boolean }>} null when below the threshold
 */
export async function checkRecurrence(reportId) {
  const report = await prisma.report.findUnique({
    where: { id: reportId },
    select: { id: true, estateId: true, unitId: true, category: true, createdAt: true },
  });
  if (!report?.unitId) return null;
  const { unitId, category } = report;
  const settings = await getEstateSettings(report.estateId);
  const key = `recurrence:${unitId}:${category}`;

  return runExclusive(key, () =>
    prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}::text))`;
      const since = new Date(report.createdAt.getTime() - settings.recurrenceWindowDays * DAY_MS);
      const stats = await tx.report.aggregate({
        where: { unitId, category, createdAt: { gte: since, lte: report.createdAt } },
        _count: { _all: true },
        _min: { createdAt: true },
        _max: { createdAt: true },
      });
      const occurrenceCount = stats._count._all;
      if (occurrenceCount < settings.recurrenceThreshold) return null;

      const fields = {
        occurrenceCount,
        windowDays: settings.recurrenceWindowDays,
        threshold: settings.recurrenceThreshold,
        lastOccurrenceAt: stats._max.createdAt,
      };
      const active = await tx.recurrenceAlert.findFirst({
        where: { unitId, category, status: { not: 'CLOSED' } },
        orderBy: { createdAt: 'desc' },
      });
      const alert = active
        ? await tx.recurrenceAlert.update({ where: { id: active.id }, data: fields })
        : await tx.recurrenceAlert.create({
            data: { unitId, category, firstOccurrenceAt: stats._min.createdAt, ...fields },
          });
      return {
        alertId: alert.id,
        estateId: report.estateId,
        unitId,
        category,
        occurrenceCount,
        created: !active,
      };
    }, TX_OPTIONS),
  );
}

const alertInclude = {
  unit: { include: { building: { select: { name: true, estateId: true } } } },
  acknowledgedBy: { select: { id: true, fullName: true } },
};

/** The RecurrenceAlert shape of the API (alert loaded with unit.building and acknowledgedBy). */
export function toRecurrenceAlert(alert) {
  return {
    id: alert.id,
    unit: { id: alert.unit.id, label: alert.unit.label, buildingName: alert.unit.building.name },
    category: alert.category,
    occurrenceCount: alert.occurrenceCount,
    threshold: alert.threshold,
    windowDays: alert.windowDays,
    firstOccurrenceAt: alert.firstOccurrenceAt,
    lastOccurrenceAt: alert.lastOccurrenceAt,
    status: alert.status,
    acknowledgedBy: alert.acknowledgedBy,
    acknowledgedAt: alert.acknowledgedAt,
    note: alert.note,
    updatedAt: alert.updatedAt,
    createdAt: alert.createdAt,
  };
}

/**
 * An alert as RecurrenceAlert, for live updates. No access check: callers filter by estate.
 * @param {string} alertId
 */
export async function getRecurrenceAlert(alertId) {
  const alert = await prisma.recurrenceAlert.findUnique({
    where: { id: alertId },
    include: alertInclude,
  });
  return alert && toRecurrenceAlert(alert);
}

// ───────────────────────────── Staff endpoints ─────────────────────────────

// Alerts only move forward: OPEN → ACKNOWLEDGED → INSPECTION_SCHEDULED → CLOSED (steps may be skipped).
const ALERT_ORDER = ['OPEN', 'ACKNOWLEDGED', 'INSPECTION_SCHEDULED', 'CLOSED'];

/**
 * Alerts in the estates the user may see, most recent repeat first.
 * @param {{ id: string, role: string }} user manager or admin
 * @param {{ estateId?: string, status?: string, page: number, pageSize: number }} query
 *   status defaults to OPEN
 */
export async function listRecurrenceAlerts(user, query) {
  const scope = await estateFilter(user, query.estateId);
  const where = { status: query.status ?? 'OPEN' };
  if (scope.estateId) where.unit = { building: { estateId: scope.estateId } };
  const [alerts, total] = await prisma.$transaction([
    prisma.recurrenceAlert.findMany({
      where,
      include: alertInclude,
      orderBy: { lastOccurrenceAt: 'desc' },
      ...toSkipTake(query),
    }),
    prisma.recurrenceAlert.count({ where }),
  ]);
  return { data: alerts.map(toRecurrenceAlert), meta: toPageMeta(query, total) };
}

/**
 * A manager acknowledges an alert, schedules an inspection or closes it, optionally with a note.
 * The first move away from OPEN records who acknowledged it.
 * @param {{ id: string, role: string }} user manager or admin
 * @param {string} alertId
 * @param {{ status: 'ACKNOWLEDGED'|'INSPECTION_SCHEDULED'|'CLOSED', note?: string }} body
 * @throws {AppError} 404 NOT_FOUND, 409 INVALID_STATUS_TRANSITION
 */
export async function updateRecurrenceAlert(user, alertId, { status, note }) {
  const alert = await prisma.recurrenceAlert.findUnique({
    where: { id: alertId },
    include: alertInclude,
  });
  const estateId = alert?.unit.building.estateId;
  if (!alert || !(await canSeeEstate(user, estateId))) {
    throw new AppError(404, 'NOT_FOUND', 'Alert not found');
  }
  if (ALERT_ORDER.indexOf(status) <= ALERT_ORDER.indexOf(alert.status)) {
    throw new AppError(
      409,
      'INVALID_STATUS_TRANSITION',
      `Cannot move from ${alert.status} to ${status}`,
    );
  }
  const changes = { status };
  if (note !== undefined) changes.note = note;
  if (alert.status === 'OPEN') {
    changes.acknowledgedById = user.id;
    changes.acknowledgedAt = new Date();
  }
  // Compare-and-set so two managers can't both move it.
  const { count } = await prisma.recurrenceAlert.updateMany({
    where: { id: alertId, status: alert.status },
    data: changes,
  });
  if (count === 0) {
    throw new AppError(
      409,
      'INVALID_STATUS_TRANSITION',
      'The alert just changed; reload and try again',
    );
  }
  eventBus.emit(EVENTS.RECURRENCE_ALERT, {
    alertId,
    estateId,
    unitId: alert.unitId,
    category: alert.category,
    occurrenceCount: alert.occurrenceCount,
    created: false,
  });
  return getRecurrenceAlert(alertId);
}
