import { prisma } from '../../config/prisma.js';
import { AppError } from '../../lib/AppError.js';
import { estateFilter } from '../properties/properties.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_PERIOD_DAYS = 30;
const HOTSPOT_LIMIT = 5;
// Days are counted in Lagos time (UTC+1, no DST).
const TIME_ZONE = 'Africa/Lagos';
const LAGOS_OFFSET_MS = 60 * 60 * 1000;
const STATUS_ORDER = ['REPORTED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED'];

/** YYYY-MM-DD in Lagos time. */
export const lagosDate = (moment) =>
  new Date(moment.getTime() + LAGOS_OFFSET_MS).toISOString().slice(0, 10);

/** Every Lagos day from `from` to `to`, inclusive. */
export function daysBetween(from, to) {
  const days = [];
  const last = lagosDate(to);
  for (let day = lagosDate(from); day <= last;) {
    days.push(day);
    day = new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
  }
  return days;
}

const round1 = (n) => Math.round(n * 10) / 10;
const byCountThen = (key) => (a, b) =>
  b.count - a.count || String(a[key]).localeCompare(String(b[key]));

/**
 * Period figures count reports created between `from` and `to`. byStatus is their status now,
 * reportsPerDay is zero-filled, averageResolutionHours uses reports resolved in the period.
 * "Open" figures ignore the period.
 * @param {{ id: string, role: string }} user manager or admin
 * @param {{ estateId: string, from?: Date, to?: Date }} query
 * @throws {AppError} 403 FORBIDDEN (estate not linked), 404 NOT_FOUND (no such estate)
 */
export async function getSummary(user, { estateId, from, to }) {
  await estateFilter(user, estateId);
  const estate = await prisma.estate.findUnique({ where: { id: estateId }, select: { id: true } });
  if (!estate) throw new AppError(404, 'NOT_FOUND', 'Estate not found');

  to ??= new Date();
  from ??= new Date(to.getTime() - DEFAULT_PERIOD_DAYS * DAY_MS);
  const inPeriod = { estateId, createdAt: { gte: from, lte: to } };
  const open = { not: 'RESOLVED' };

  const [
    reports,
    incidents,
    openReports,
    openIncidents,
    dangerousOpen,
    openRecurrenceAlerts,
    categories,
    statuses,
    unitCounts,
    perDay,
    [resolution],
  ] = await Promise.all([
    prisma.report.count({ where: inPeriod }),
    prisma.incident.count({ where: inPeriod }),
    prisma.report.count({ where: { estateId, status: open } }),
    prisma.incident.count({ where: { estateId, status: open } }),
    prisma.report.count({ where: { estateId, status: open, isPotentiallyDangerous: true } }),
    prisma.recurrenceAlert.count({
      where: { status: { not: 'CLOSED' }, unit: { building: { estateId } } },
    }),
    prisma.report.groupBy({ by: ['category'], where: inPeriod, _count: { _all: true } }),
    prisma.report.groupBy({ by: ['status'], where: inPeriod, _count: { _all: true } }),
    prisma.report.groupBy({
      by: ['unitId'],
      where: { ...inPeriod, unitId: { not: null } },
      _count: { _all: true },
      orderBy: [{ _count: { unitId: 'desc' } }, { unitId: 'asc' }],
      take: HOTSPOT_LIMIT,
    }),
    prisma.$queryRaw`
      SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${TIME_ZONE}, 'YYYY-MM-DD') AS day,
             COUNT(*)::int AS count
      FROM "reports"
      WHERE "estateId" = ${estateId} AND "createdAt" >= ${from} AND "createdAt" <= ${to}
      GROUP BY day`,
    prisma.$queryRaw`
      SELECT AVG(EXTRACT(EPOCH FROM ("resolvedAt" - "createdAt"))) / 3600 AS hours
      FROM "reports"
      WHERE "estateId" = ${estateId} AND "resolvedAt" >= ${from} AND "resolvedAt" <= ${to}`,
  ]);

  const units = await prisma.unit.findMany({
    where: { id: { in: unitCounts.map((group) => group.unitId) } },
    select: { id: true, label: true, building: { select: { name: true } } },
  });
  const unitById = new Map(units.map((unit) => [unit.id, unit]));
  const countByDay = new Map(perDay.map((row) => [row.day, row.count]));
  const hours = resolution?.hours;

  return {
    estateId,
    from,
    to,
    totals: { reports, openReports, incidents, openIncidents, dangerousOpen, openRecurrenceAlerts },
    // AVG comes back as a Prisma Decimal.
    averageResolutionHours: hours == null ? null : round1(Number(hours)),
    byCategory: categories
      .map((group) => ({ category: group.category, count: group._count._all }))
      .sort(byCountThen('category')),
    byStatus: statuses
      .map((group) => ({ status: group.status, count: group._count._all }))
      .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status)),
    hotspots: unitCounts.map((group) => {
      const unit = unitById.get(group.unitId);
      return {
        unitId: group.unitId,
        unitLabel: unit?.label ?? null,
        buildingName: unit?.building.name ?? null,
        reportCount: group._count._all,
      };
    }),
    reportsPerDay: daysBetween(from, to).map((date) => ({
      date,
      count: countByDay.get(date) ?? 0,
    })),
  };
}
