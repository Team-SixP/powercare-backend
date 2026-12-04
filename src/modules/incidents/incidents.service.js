// incidents service: grouping reports into incidents (report.created handler); listing, details,
// type override and status changes come with the incident endpoints.
import { prisma } from '../../config/prisma.js';
import { runExclusive } from '../../lib/keyedQueue.js';
import { formatIncidentRef } from '../../lib/references.js';
import { getEstateSettings } from '../properties/properties.service.js';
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
  const reportCount = groups.reduce((n, g) => n + g._count._all, 0);
  const unitCount = groups.filter((g) => g.unitId !== null).length;
  const hasCommonArea = groups.some((g) => g.unitId === null);
  const firstReportedAt = new Date(Math.min(...groups.map((g) => g._min.createdAt.getTime())));
  const lastReportedAt = new Date(Math.max(...groups.map((g) => g._max.createdAt.getTime())));
  await tx.incident.update({
    where: { id: incidentId },
    data: { reportCount, affectedUnitCount: unitCount, firstReportedAt, lastReportedAt },
  });
  return { reportCount, unitCount, hasCommonArea };
}

/** Links a report to an incident; the report takes the incident's status. */
async function attachReport(tx, report, incident) {
  await tx.report.update({
    where: { id: report.id },
    data: {
      incidentId: incident.id,
      ...(incident.status !== report.status && {
        status: incident.status,
        statusHistory: {
          create: {
            fromStatus: report.status,
            toStatus: incident.status,
            note: `Joined ${formatIncidentRef(incident.number)}`,
          },
        },
      }),
    },
  });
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
  if (
    !isGridOutage(
      candidates.map((c) => c.buildingId),
      settings.gridOutageMinBuildings,
    )
  ) {
    return null;
  }
  const ids = candidates.map((c) => c.id);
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
          note: `Outages in ${new Set(candidates.map((c) => c.buildingId)).size} buildings`,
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

      const open = await tx.incident.findMany({
        where: {
          estateId: report.estateId,
          status: { not: 'RESOLVED' },
          lastReportedAt: { gte: since },
          OR: [{ buildingId: report.buildingId }, { buildingId: null, type: 'GRID_OUTAGE' }],
        },
        orderBy: { lastReportedAt: 'desc' },
      });
      let incident = open.find((i) => i.type === 'GRID_OUTAGE') ?? open[0];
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
