// recurrence service: detects flats whose same fault keeps coming back (report.created handler).
// Listing and updating alerts come with the recurrence endpoints.
import { prisma } from '../../config/prisma.js';
import { runExclusive } from '../../lib/keyedQueue.js';
import { getEstateSettings } from '../properties/properties.service.js';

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

/** The RecurrenceAlert shape of the API (alert loaded with unit.building and acknowledgedBy). */
export function toRecurrenceAlert(a) {
  return {
    id: a.id,
    unit: { id: a.unit.id, label: a.unit.label, buildingName: a.unit.building.name },
    category: a.category,
    occurrenceCount: a.occurrenceCount,
    threshold: a.threshold,
    windowDays: a.windowDays,
    firstOccurrenceAt: a.firstOccurrenceAt,
    lastOccurrenceAt: a.lastOccurrenceAt,
    status: a.status,
    acknowledgedBy: a.acknowledgedBy,
    acknowledgedAt: a.acknowledgedAt,
    createdAt: a.createdAt,
  };
}

/**
 * An alert as RecurrenceAlert, for live updates. No access check: callers filter by estate.
 * @param {string} alertId
 */
export async function getRecurrenceAlert(alertId) {
  const a = await prisma.recurrenceAlert.findUnique({
    where: { id: alertId },
    include: {
      unit: { include: { building: { select: { name: true } } } },
      acknowledgedBy: { select: { id: true, fullName: true } },
    },
  });
  return a && toRecurrenceAlert(a);
}
