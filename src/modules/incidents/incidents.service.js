// incidents service: grouping reports into incidents (report.created handler), and listing,
// details, type override, status and severity for staff.
import { prisma } from '../../config/prisma.js';
import { AppError } from '../../lib/AppError.js';
import { runExclusive } from '../../lib/keyedQueue.js';
import { toPageMeta, toSkipTake } from '../../lib/pagination.js';
import { formatIncidentRef } from '../../lib/references.js';
import { assertTransition } from '../../lib/statusMachine.js';
import { EVENTS, eventBus } from '../../events/eventBus.js';
import { assignmentInclude, toAssignmentResponse } from '../assignments/assignments.format.js';
import { canSeeEstate, estateFilter, getEstateSettings } from '../properties/properties.service.js';
import { reportSummaryInclude, toReportSummary } from '../reports/reports.service.js';
import {
  incidentTitle,
  isGridOutage,
  isGroupable,
  suggestBuildingIncidentType,
} from './grouping.js';

const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 };

/** Serialises grouping per estate across processes (Postgres advisory lock, released on commit). */
const lockEstate = (tx, estateId) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`grouping:${estateId}`}::text))`;

/** Recomputes the cached counts of an incident and returns them. */
async function refreshCounts(tx, incidentId) {
  const groups = await tx.report.groupBy({
    by: ['unitId'],
    where: { incidentId },
    _count: { _all: true },
    _min: { createdAt: true },
    _max: { createdAt: true },
  });
  const reportCount = groups.reduce((total, group) => total + group._count._all, 0);
  const unitCount = groups.filter((group) => group.unitId !== null).length;
  const hasCommonArea = groups.some((group) => group.unitId === null);
  const firstTimes = groups.map((group) => group._min.createdAt.getTime());
  const lastTimes = groups.map((group) => group._max.createdAt.getTime());
  const firstReportedAt = new Date(Math.min(...firstTimes));
  const lastReportedAt = new Date(Math.max(...lastTimes));
  await tx.incident.update({
    where: { id: incidentId },
    data: { reportCount, affectedUnitCount: unitCount, firstReportedAt, lastReportedAt },
  });
  return { reportCount, unitCount, hasCommonArea };
}

/** Links a report to an incident; the report takes the incident's status. */
async function attachReport(tx, report, incident) {
  const changes = { incidentId: incident.id };
  if (incident.status !== report.status) {
    changes.status = incident.status;
    changes.statusHistory = {
      create: {
        fromStatus: report.status,
        toStatus: incident.status,
        note: `Joined ${formatIncidentRef(incident.number)}`,
      },
    };
  }
  await tx.report.update({ where: { id: report.id }, data: changes });
}

/**
 * Merges open, unassigned building outages into one GRID_OUTAGE incident when outages are
 * open in at least gridOutageMinBuildings buildings. Incidents a manager has classified or
 * assigned are left alone. Reports are moved, never deleted; the emptied incidents are removed.
 * @returns {Promise<{ incident: object, mergedIncidentIds: string[] } | null>}
 */
async function mergeIntoGridOutage(tx, report, settings, since) {
  const candidates = await tx.incident.findMany({
    where: {
      estateId: report.estateId,
      buildingId: { not: null },
      status: 'REPORTED',
      typeSource: 'SYSTEM',
      lastReportedAt: { gte: since },
    },
    select: { id: true, buildingId: true },
  });
  const buildingIds = candidates.map((candidate) => candidate.buildingId);
  if (!isGridOutage(buildingIds, settings.gridOutageMinBuildings)) return null;
  const ids = candidates.map((candidate) => candidate.id);
  const grid = await tx.incident.create({
    data: {
      estateId: report.estateId,
      buildingId: null,
      title: incidentTitle('GRID_OUTAGE', { estateName: report.estate.name }),
      type: 'GRID_OUTAGE',
      typeSource: 'SYSTEM',
      firstReportedAt: report.createdAt,
      lastReportedAt: report.createdAt,
      statusHistory: {
        create: {
          fromStatus: null,
          toStatus: 'REPORTED',
          note: `Outages in ${new Set(buildingIds).size} buildings`,
        },
      },
    },
  });
  await tx.report.updateMany({ where: { incidentId: { in: ids } }, data: { incidentId: grid.id } });
  await tx.incident.deleteMany({ where: { id: { in: ids } } });
  await refreshCounts(tx, grid.id);
  return { incident: grid, mergedIncidentIds: ids };
}

/**
 * report.created handler: attaches an outage report to an open incident in the same building
 * (or the estate's open grid outage) whose last report is within groupingWindowMinutes, or
 * creates a new incident. Suggests the incident type unless a manager has set it.
 * @param {string} reportId
 * @returns {Promise<null | { incidentId: string, estateId: string, created: boolean,
 *   typeChange: { from: string, to: string } | null, mergedIncidentIds: string[] }>}
 *   null when the report is not grouped (not an outage, already grouped, or not found)
 */
export async function groupReport(reportId) {
  const report = await prisma.report.findUnique({
    where: { id: reportId },
    include: {
      estate: { select: { name: true } },
      building: { select: { name: true } },
      unit: { select: { label: true } },
    },
  });
  if (!report || report.incidentId || !isGroupable(report.category)) return null;
  const settings = await getEstateSettings(report.estateId);

  return runExclusive(`grouping:${report.estateId}`, () =>
    prisma.$transaction(async (tx) => {
      await lockEstate(tx, report.estateId);
      const since = new Date(report.createdAt.getTime() - settings.groupingWindowMinutes * 60_000);

      const openIncidents = await tx.incident.findMany({
        where: {
          estateId: report.estateId,
          status: { not: 'RESOLVED' },
          lastReportedAt: { gte: since },
          OR: [{ buildingId: report.buildingId }, { buildingId: null, type: 'GRID_OUTAGE' }],
        },
        orderBy: { lastReportedAt: 'desc' },
      });
      let incident =
        openIncidents.find((candidate) => candidate.type === 'GRID_OUTAGE') ?? openIncidents[0];
      const created = !incident;
      if (created) {
        const type = suggestBuildingIncidentType({ unitCount: 1, hasCommonArea: !report.unitId });
        incident = await tx.incident.create({
          data: {
            estateId: report.estateId,
            buildingId: report.buildingId,
            title: incidentTitle(type, {
              category: report.category,
              buildingName: report.building.name,
              unitLabel: report.unit?.label,
            }),
            type,
            typeSource: 'SYSTEM',
            firstReportedAt: report.createdAt,
            lastReportedAt: report.createdAt,
            statusHistory: { create: { fromStatus: null, toStatus: 'REPORTED' } },
          },
        });
      }
      await attachReport(tx, report, incident);
      const counts = await refreshCounts(tx, incident.id);

      let typeChange = null;
      if (!created && incident.typeSource === 'SYSTEM' && incident.type !== 'GRID_OUTAGE') {
        const suggested = suggestBuildingIncidentType(counts);
        if (suggested !== incident.type) {
          await tx.incident.update({
            where: { id: incident.id },
            data: {
              type: suggested,
              title: incidentTitle(suggested, { buildingName: report.building.name }),
            },
          });
          typeChange = { from: incident.type, to: suggested };
        }
      }

      if (incident.type !== 'GRID_OUTAGE') {
        const merged = await mergeIntoGridOutage(tx, report, settings, since);
        if (merged) {
          return {
            incidentId: merged.incident.id,
            estateId: report.estateId,
            created: true,
            typeChange: { from: typeChange?.to ?? incident.type, to: 'GRID_OUTAGE' },
            mergedIncidentIds: merged.mergedIncidentIds,
          };
        }
      }
      return {
        incidentId: incident.id,
        estateId: report.estateId,
        created,
        typeChange,
        mergedIncidentIds: [],
      };
    }, TX_OPTIONS),
  );
}

// ───────────────────────────── Staff endpoints ─────────────────────────────

const notFound = () => new AppError(404, 'NOT_FOUND', 'Incident not found');
const person = { select: { id: true, fullName: true } };

const summaryInclude = {
  building: { select: { id: true, name: true } },
  _count: { select: { reports: { where: { isPotentiallyDangerous: true } } } },
};

/** The IncidentSummary shape of the API. */
export function toIncidentSummary(incident) {
  return {
    id: incident.id,
    reference: formatIncidentRef(incident.number),
    title: incident.title,
    type: incident.type,
    typeSource: incident.typeSource,
    status: incident.status,
    severity: incident.severity,
    estateId: incident.estateId,
    building: incident.building,
    reportCount: incident.reportCount,
    affectedUnitCount: incident.affectedUnitCount,
    hasDangerousReports: incident._count.reports > 0,
    firstReportedAt: incident.firstReportedAt,
    lastReportedAt: incident.lastReportedAt,
    resolvedAt: incident.resolvedAt,
  };
}

/**
 * An incident as IncidentSummary, for live updates. No access check: callers filter by estate.
 * @param {string} incidentId
 */
export async function getIncidentSummary(incidentId) {
  const incident = await prisma.incident.findUnique({
    where: { id: incidentId },
    include: summaryInclude,
  });
  return incident && toIncidentSummary(incident);
}

/**
 * Incidents the user may see, most recently active first.
 * @param {{ id: string, role: string }} user
 * @param {{ estateId?: string, buildingId?: string, status?: string[], type?: string,
 *   page: number, pageSize: number }} query
 * @throws {AppError} 403 FORBIDDEN for an estate the user is not linked to
 */
export async function listIncidents(user, query) {
  const where = { ...(await estateFilter(user, query.estateId)) };
  if (query.buildingId) where.buildingId = query.buildingId;
  if (query.status) where.status = { in: query.status };
  if (query.type) where.type = query.type;
  const [rows, total] = await prisma.$transaction([
    prisma.incident.findMany({
      where,
      include: summaryInclude,
      orderBy: [{ lastReportedAt: 'desc' }, { number: 'desc' }],
      ...toSkipTake(query),
    }),
    prisma.incident.count({ where }),
  ]);
  return { data: rows.map(toIncidentSummary), meta: toPageMeta(query, total) };
}

async function findVisible(user, incidentId) {
  const incident = await prisma.incident.findUnique({ where: { id: incidentId } });
  if (!incident || !(await canSeeEstate(user, incident.estateId))) throw notFound();
  return incident;
}

/**
 * Full incident: linked reports, affected buildings and flats, jobs and history.
 * @param {{ id: string, role: string }} user
 * @param {string} incidentId
 * @throws {AppError} 404 NOT_FOUND (also when the incident is in another estate)
 */
export async function getIncident(user, incidentId) {
  await findVisible(user, incidentId);
  const incident = await prisma.incident.findUnique({
    where: { id: incidentId },
    include: {
      ...summaryInclude,
      classifiedBy: person,
      reports: { include: reportSummaryInclude, orderBy: { createdAt: 'asc' } },
      statusHistory: { include: { changedBy: person }, orderBy: { createdAt: 'asc' } },
      assignments: { include: assignmentInclude, orderBy: { assignedAt: 'asc' } },
    },
  });
  const buildings = new Map();
  const units = new Map();
  for (const report of incident.reports) {
    buildings.set(report.buildingId, { id: report.buildingId, name: report.building.name });
    if (report.unitId) {
      units.set(report.unitId, {
        id: report.unitId,
        label: report.unit.label,
        buildingName: report.building.name,
      });
    }
  }
  return {
    ...toIncidentSummary(incident),
    affectedBuildings: [...buildings.values()],
    affectedUnits: [...units.values()],
    reports: incident.reports.map(toReportSummary),
    severityNote: incident.severityNote,
    classifiedBy: incident.classifiedBy,
    classifiedAt: incident.classifiedAt,
    statusHistory: incident.statusHistory.map((entry) => ({
      fromStatus: entry.fromStatus,
      toStatus: entry.toStatus,
      changedBy: entry.changedBy,
      note: entry.note,
      createdAt: entry.createdAt,
    })),
    assignments: incident.assignments.map(toAssignmentResponse),
  };
}

const announce = (incident) =>
  eventBus.emit(EVENTS.INCIDENT_UPDATED, {
    incidentId: incident.id,
    estateId: incident.estateId,
    created: false,
    typeChange: null,
    mergedIncidentIds: [],
  });

/**
 * A manager corrects the incident type. typeSource becomes MANAGER, so grouping never changes
 * it again. The title follows the new type.
 * @param {{ id: string, role: string }} user
 * @param {string} incidentId
 * @param {{ type: string }} body
 */
export async function overrideType(user, incidentId, { type }) {
  const incident = await findVisible(user, incidentId);
  const firstReport = await prisma.report.findFirst({
    where: { incidentId },
    orderBy: { createdAt: 'asc' },
    select: { category: true, unit: { select: { label: true } } },
  });
  const place = await prisma.incident.findUnique({
    where: { id: incidentId },
    select: { estate: { select: { name: true } }, building: { select: { name: true } } },
  });
  const title = incidentTitle(type, {
    category: firstReport?.category,
    buildingName: place.building?.name,
    unitLabel: incident.affectedUnitCount === 1 ? firstReport?.unit?.label : null,
    estateName: place.estate.name,
  });
  await prisma.incident.update({
    where: { id: incidentId },
    data: {
      type,
      title,
      typeSource: 'MANAGER',
      classifiedById: user.id,
      classifiedAt: new Date(),
    },
  });
  announce(incident);
  return getIncident(user, incidentId);
}

/**
 * Moves an incident one step (compare-and-set, so two people can't both move it) and its reports
 * with it, writing history for each. RESOLVED sets resolvedAt. Run inside a transaction.
 * @param {import('@prisma/client').Prisma.TransactionClient} tx
 * @param {{ id: string, number: number, status: string }} incident as read before the move
 * @param {string} status
 * @param {{ userId: string, note?: string }} by
 * @throws {AppError} 409 INVALID_STATUS_TRANSITION
 */
export async function moveIncidentStatus(tx, incident, status, { userId, note }) {
  assertTransition(incident.status, status);
  const resolvedAt = status === 'RESOLVED' ? new Date() : null;
  const { count } = await tx.incident.updateMany({
    where: { id: incident.id, status: incident.status },
    data: { status, resolvedAt },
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
      incidentId: incident.id,
      fromStatus: incident.status,
      toStatus: status,
      changedById: userId,
      note,
    },
  });
  const reports = await tx.report.findMany({
    where: { incidentId: incident.id, status: { not: status } },
    select: { id: true, status: true },
  });
  if (reports.length === 0) return;
  await tx.report.updateMany({
    where: { id: { in: reports.map((report) => report.id) } },
    data: { status, resolvedAt },
  });
  await tx.statusHistory.createMany({
    data: reports.map((report) => ({
      reportId: report.id,
      fromStatus: report.status,
      toStatus: status,
      changedById: userId,
      note: `Via ${formatIncidentRef(incident.number)}`,
    })),
  });
}

/**
 * Moves an incident one step along REPORTED → ASSIGNED → IN_PROGRESS → RESOLVED. Its reports
 * follow, each with a history entry; RESOLVED also sets resolvedAt on all of them.
 * @param {{ id: string, role: string }} user
 * @param {string} incidentId
 * @param {{ status: string, note?: string }} body
 * @throws {AppError} 409 INVALID_STATUS_TRANSITION
 */
export async function updateStatus(user, incidentId, { status, note }) {
  const incident = await findVisible(user, incidentId);
  assertTransition(incident.status, status);
  await prisma.$transaction((tx) =>
    moveIncidentStatus(tx, incident, status, { userId: user.id, note }),
  );
  announce(incident);
  return getIncident(user, incidentId);
}

/**
 * A manager or technician confirms the incident's severity. This is the human decision; the
 * AI's suggestion on each report is left as it is.
 * @param {{ id: string, role: string }} user
 * @param {string} incidentId
 * @param {{ severity: string, note?: string }} body
 */
export async function confirmSeverity(user, incidentId, { severity, note }) {
  const incident = await findVisible(user, incidentId);
  await prisma.incident.update({
    where: { id: incidentId },
    data: { severity, severityNote: note ?? null },
  });
  announce(incident);
  return getIncident(user, incidentId);
}
