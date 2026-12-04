import { it, expect, beforeEach, afterEach } from '@jest/globals';
import {
  cleanup,
  createEstate,
  createReport,
  createStaff,
  describeDb,
  minutesAgo,
  prisma,
} from '../../helpers/db.js';

const { groupReport } = await import('../../../src/modules/incidents/incidents.service.js');

let estate;
let A;
let B;
let C;
const users = [];

async function setup(settings) {
  ({
    estate,
    buildings: { A, B, C },
  } = await createEstate(settings));
}
const incidentsOf = () =>
  prisma.incident.findMany({ where: { estateId: estate.id }, include: { reports: true } });

describeDb('groupReport (report.created → incidents)', () => {
  beforeEach(() => setup({ groupingWindowMinutes: 30, gridOutageMinBuildings: 2 }));
  afterEach(() => cleanup(estate.id, users.splice(0)));

  it('opens a single-flat incident for the first outage report', async () => {
    const r = await createReport({ building: B, unit: B.units[0] });

    const result = await groupReport(r.id);

    expect(result).toMatchObject({ created: true, typeChange: null });
    const [inc] = await incidentsOf();
    expect(inc).toMatchObject({
      type: 'UNIT_FAULT',
      typeSource: 'SYSTEM',
      status: 'REPORTED',
      title: `No power — Block B, Flat ${B.units[0].label}`,
      buildingId: B.id,
      reportCount: 1,
      affectedUnitCount: 1,
    });
    expect(inc.reports.map((x) => x.id)).toEqual([r.id]);
  });

  it('adds a second flat to the open incident and upgrades it to a building fault', async () => {
    const first = await createReport({ building: B, unit: B.units[0], createdAt: minutesAgo(10) });
    await groupReport(first.id);
    const second = await createReport({ building: B, unit: B.units[1], category: 'PARTIAL_POWER' });

    const result = await groupReport(second.id);

    expect(result).toMatchObject({
      created: false,
      typeChange: { from: 'UNIT_FAULT', to: 'BUILDING_FAULT' },
    });
    const incidents = await incidentsOf();
    expect(incidents).toHaveLength(1);
    expect(incidents[0]).toMatchObject({
      type: 'BUILDING_FAULT',
      title: 'Power outage — Block B',
      reportCount: 2,
      affectedUnitCount: 2,
    });
    expect(incidents[0].lastReportedAt).toEqual(second.createdAt);
  });

  it('counts the same flat once', async () => {
    for (const minutes of [5, 0]) {
      const r = await createReport({
        building: B,
        unit: B.units[0],
        createdAt: minutesAgo(minutes),
      });
      await groupReport(r.id);
    }
    const [inc] = await incidentsOf();
    expect(inc).toMatchObject({ type: 'UNIT_FAULT', reportCount: 2, affectedUnitCount: 1 });
  });

  it('treats a common-area outage as a building fault', async () => {
    const r = await createReport({ building: B, unit: null });
    await groupReport(r.id);
    const [inc] = await incidentsOf();
    expect(inc).toMatchObject({ type: 'BUILDING_FAULT', affectedUnitCount: 0, reportCount: 1 });
  });

  it('opens a new incident when the last report is outside the grouping window', async () => {
    const old = await createReport({ building: B, unit: B.units[0], createdAt: minutesAgo(45) });
    await groupReport(old.id);
    const fresh = await createReport({ building: B, unit: B.units[1] });

    expect(await groupReport(fresh.id)).toMatchObject({ created: true });
    expect(await incidentsOf()).toHaveLength(2);
  });

  it('reads the window from the estate settings', async () => {
    await prisma.estateSettings.update({
      where: { estateId: estate.id },
      data: { groupingWindowMinutes: 5 },
    });
    const old = await createReport({ building: B, unit: B.units[0], createdAt: minutesAgo(10) });
    await groupReport(old.id);
    const fresh = await createReport({ building: B, unit: B.units[1] });

    expect(await groupReport(fresh.id)).toMatchObject({ created: true });
  });

  it('never groups resolved incidents or other buildings', async () => {
    const r1 = await createReport({ building: B, unit: B.units[0], createdAt: minutesAgo(5) });
    const { incidentId } = await groupReport(r1.id);
    await prisma.incident.update({ where: { id: incidentId }, data: { status: 'RESOLVED' } });
    const r2 = await createReport({ building: B, unit: B.units[1] });

    expect((await groupReport(r2.id)).incidentId).not.toBe(incidentId);
  });

  it('leaves non-outage faults as single reports', async () => {
    const r = await createReport({ building: B, unit: B.units[0], category: 'SOCKET' });

    expect(await groupReport(r.id)).toBeNull();
    expect(await incidentsOf()).toHaveLength(0);
  });

  it('keeps a type set by a manager', async () => {
    const r1 = await createReport({ building: B, unit: B.units[0], createdAt: minutesAgo(5) });
    const { incidentId } = await groupReport(r1.id);
    await prisma.incident.update({
      where: { id: incidentId },
      data: { type: 'UNIT_FAULT', typeSource: 'MANAGER', title: 'Meter fault — 1A' },
    });
    const r2 = await createReport({ building: B, unit: B.units[1] });

    expect(await groupReport(r2.id)).toMatchObject({ typeChange: null });
    const [inc] = await incidentsOf();
    expect(inc).toMatchObject({ type: 'UNIT_FAULT', title: 'Meter fault — 1A', reportCount: 2 });
  });

  it('gives a report the status of the incident it joins and records it', async () => {
    const r1 = await createReport({ building: B, unit: B.units[0], createdAt: minutesAgo(5) });
    const { incidentId } = await groupReport(r1.id);
    const inc = await prisma.incident.update({
      where: { id: incidentId },
      data: { status: 'ASSIGNED' },
    });
    const r2 = await createReport({ building: B, unit: B.units[1] });

    await groupReport(r2.id);

    const saved = await prisma.report.findUnique({
      where: { id: r2.id },
      include: { statusHistory: { orderBy: { createdAt: 'asc' } } },
    });
    expect(saved.status).toBe('ASSIGNED');
    expect(saved.statusHistory.map((h) => [h.fromStatus, h.toStatus])).toEqual([
      [null, 'REPORTED'],
      ['REPORTED', 'ASSIGNED'],
    ]);
    expect(saved.statusHistory[1].note).toBe(`Joined INC-${String(inc.number).padStart(6, '0')}`);
  });

  it('merges outages in enough buildings into one grid outage', async () => {
    const ra = await createReport({ building: A, unit: A.units[0], createdAt: minutesAgo(3) });
    await groupReport(ra.id);
    const rb = await createReport({ building: B, unit: B.units[0] });

    const result = await groupReport(rb.id);

    expect(result).toMatchObject({ created: true, typeChange: { to: 'GRID_OUTAGE' } });
    expect(result.mergedIncidentIds).toHaveLength(2);
    const incidents = await incidentsOf();
    expect(incidents).toHaveLength(1);
    expect(incidents[0]).toMatchObject({
      type: 'GRID_OUTAGE',
      buildingId: null,
      title: `Grid outage — ${estate.name}`,
      reportCount: 2,
      affectedUnitCount: 2,
    });

    // Later reports from any building join the grid outage.
    const rc = await createReport({ building: C, unit: C.units[0] });
    expect(await groupReport(rc.id)).toMatchObject({ incidentId: incidents[0].id, created: false });
    expect((await incidentsOf())[0].reportCount).toBe(3);
  });

  it('does not merge incidents that are already assigned', async () => {
    const ra = await createReport({ building: A, unit: A.units[0], createdAt: minutesAgo(3) });
    const { incidentId } = await groupReport(ra.id);
    await prisma.incident.update({ where: { id: incidentId }, data: { status: 'ASSIGNED' } });
    const rb = await createReport({ building: B, unit: B.units[0] });

    expect(await groupReport(rb.id)).toMatchObject({ created: true, typeChange: null });
    expect(await incidentsOf()).toHaveLength(2);
  });

  it('respects gridOutageMinBuildings', async () => {
    await prisma.estateSettings.update({
      where: { estateId: estate.id },
      data: { gridOutageMinBuildings: 3 },
    });
    for (const b of [A, B]) {
      const r = await createReport({ building: b, unit: b.units[0] });
      await groupReport(r.id);
    }
    expect((await incidentsOf()).map((i) => i.type).sort()).toEqual(['UNIT_FAULT', 'UNIT_FAULT']);
  });

  it('puts 12 Block B reports arriving together into one incident', async () => {
    users.push((await createStaff('MANAGER', estate.id)).id);
    const reports = await Promise.all(B.units.map((unit) => createReport({ building: B, unit })));

    const results = await Promise.all(reports.map((r) => groupReport(r.id)));

    expect(results.filter((r) => r.created)).toHaveLength(1);
    const incidents = await incidentsOf();
    expect(incidents).toHaveLength(1);
    expect(incidents[0]).toMatchObject({
      type: 'BUILDING_FAULT',
      reportCount: 12,
      affectedUnitCount: 12,
    });
  });
});
