import { it, expect, beforeAll, afterAll } from '@jest/globals';
import {
  cleanup,
  createEstate,
  createReport,
  createStaff,
  daysAgo,
  describeDb,
  prisma,
} from '../../helpers/db.js';

const { default: request } = await import('supertest');
const { buildApp } = await import('../../../src/app.js');
const { signAccessToken } = await import('../../../src/lib/tokens.js');
const { groupReport } = await import('../../../src/modules/incidents/incidents.service.js');

const app = buildApp();
const call = (path, user) =>
  request(app)
    .get(`/api/v1${path}`)
    .set('Authorization', `Bearer ${signAccessToken(user).token}`);

let estate;
let other;
let A;
let B;
let manager;
let tech;
let otherManager;
let admin;
const now = new Date();

describeDb('analytics summary', () => {
  beforeAll(async () => {
    ({
      estate,
      buildings: { A, B },
    } = await createEstate());
    ({ estate: other } = await createEstate());
    manager = await createStaff('MANAGER', estate.id);
    tech = await createStaff('TECHNICIAN', estate.id);
    otherManager = await createStaff('MANAGER', other.id);
    admin = await createStaff('ADMIN');

    // Flat A1: 3 socket faults; one resolved after 4 hours, one after 8 hours.
    const s1 = await createReport({
      building: A,
      unit: A.units[0],
      category: 'SOCKET',
      createdAt: daysAgo(5, now),
    });
    const s2 = await createReport({
      building: A,
      unit: A.units[0],
      category: 'SOCKET',
      createdAt: daysAgo(3, now),
    });
    await createReport({
      building: A,
      unit: A.units[0],
      category: 'SOCKET',
      createdAt: daysAgo(1, now),
    });
    const resolveAfter = (r, hours) =>
      prisma.report.update({
        where: { id: r.id },
        data: {
          status: 'RESOLVED',
          resolvedAt: new Date(r.createdAt.getTime() + hours * 3_600_000),
        },
      });
    await resolveAfter(s1, 4);
    await resolveAfter(s2, 8);
    // Flat A2: one dangerous fault, still open.
    const dangerousReport = await createReport({
      building: A,
      unit: A.units[1],
      category: 'SPARKS_OR_SMOKE',
      isPotentiallyDangerous: true,
      createdAt: daysAgo(1, now),
    });
    // Block B outage today: two flats, one incident.
    const o1 = await createReport({ building: B, unit: B.units[0] });
    const o2 = await createReport({ building: B, unit: B.units[1] });
    await groupReport(o1.id);
    await groupReport(o2.id);
    // Jobs: the Block B outage is being worked on; the A2 fault is done, waiting for the manager.
    const outage = await prisma.incident.findFirstOrThrow({ where: { estateId: estate.id } });
    await prisma.assignment.create({
      data: {
        incidentId: outage.id,
        technicianId: tech.id,
        assignedById: manager.id,
        startedAt: now,
      },
    });
    await prisma.assignment.create({
      data: {
        reportId: dangerousReport.id,
        technicianId: tech.id,
        assignedById: manager.id,
        startedAt: daysAgo(1, now),
        completedAt: now,
        workDone: 'Replaced the burnt socket',
      },
    });
    // Outside the default 30 days.
    await createReport({ building: A, unit: A.units[2], createdAt: daysAgo(45, now) });
    await prisma.recurrenceAlert.create({
      data: {
        unitId: A.units[0].id,
        category: 'SOCKET',
        occurrenceCount: 3,
        windowDays: 60,
        threshold: 3,
        firstOccurrenceAt: daysAgo(5, now),
        lastOccurrenceAt: daysAgo(1, now),
      },
    });
  });
  afterAll(async () => {
    await cleanup(other.id);
    await cleanup(estate.id, [manager.id, tech.id, otherManager.id, admin.id]);
  });

  it('sums up the last 30 days for the estate', async () => {
    const res = await call(`/analytics/summary?estateId=${estate.id}`, manager);

    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(new Date(d.to).getTime() - new Date(d.from).getTime()).toBe(30 * 86_400_000);
    expect(d.totals).toEqual({
      reports: 6,
      openReports: 5, // 4 in the period + the old one
      incidents: 1,
      openIncidents: 1,
      dangerousOpen: 1,
      openRecurrenceAlerts: 1,
      jobsInProgress: 1,
      jobsAwaitingConfirmation: 1,
    });
    expect(d.averageResolutionHours).toBe(6);
    expect(d.byCategory).toEqual([
      { category: 'SOCKET', count: 3 },
      { category: 'NO_POWER', count: 2 },
      { category: 'SPARKS_OR_SMOKE', count: 1 },
    ]);
    expect(d.byStatus).toEqual([
      { status: 'REPORTED', count: 4 },
      { status: 'RESOLVED', count: 2 },
    ]);
    expect(d.hotspots[0]).toEqual({
      unitId: A.units[0].id,
      unitLabel: A.units[0].label,
      buildingName: 'Block A',
      reportCount: 3,
    });
    expect(d.hotspots).toHaveLength(4);
    expect(d.reportsPerDay.length).toBeGreaterThanOrEqual(31);
    expect(d.reportsPerDay.reduce((sum, day) => sum + day.count, 0)).toBe(6);
    expect(d.reportsPerDay.at(-1).count).toBe(2);
  });

  it('shows every building on the status board, with what is open there now', async () => {
    const res = await call(`/analytics/summary?estateId=${estate.id}`, manager);

    expect(res.body.data.buildings).toEqual([
      {
        buildingId: A.id,
        buildingName: 'Block A',
        openReports: 3, // socket A1, sparks A2 and the 45-day-old outage in A3
        affectedUnits: 3,
        dangerousOpen: 1,
        openIncidents: 0,
        hasOutage: true,
        openByCategory: [
          { category: 'NO_POWER', count: 1 },
          { category: 'SOCKET', count: 1 },
          { category: 'SPARKS_OR_SMOKE', count: 1 },
        ],
      },
      {
        buildingId: B.id,
        buildingName: 'Block B',
        openReports: 2,
        affectedUnits: 2,
        dangerousOpen: 0,
        openIncidents: 1,
        hasOutage: true,
        openByCategory: [{ category: 'NO_POWER', count: 2 }],
      },
      expect.objectContaining({
        buildingName: 'Block C',
        openReports: 0,
        affectedUnits: 0,
        hasOutage: false,
        openByCategory: [],
      }),
    ]);
  });

  it('narrows to a chosen period', async () => {
    const from = daysAgo(4, now).toISOString();
    const to = daysAgo(2, now).toISOString();
    const res = await call(
      `/analytics/summary?estateId=${estate.id}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      admin,
    );

    expect(res.body.data.totals.reports).toBe(1);
    expect(res.body.data.averageResolutionHours).toBe(8);
    expect(res.body.data.reportsPerDay).toHaveLength(3);
  });

  it('is empty for a quiet estate and protected for others', async () => {
    const quiet = await call(`/analytics/summary?estateId=${other.id}`, otherManager);
    expect(quiet.body.data).toMatchObject({
      totals: { reports: 0, openReports: 0 },
      averageResolutionHours: null,
      byCategory: [],
      hotspots: [],
    });
    expect(quiet.body.data.totals).toMatchObject({
      jobsInProgress: 0,
      jobsAwaitingConfirmation: 0,
    });
    expect(quiet.body.data.buildings).toHaveLength(3);
    expect(quiet.body.data.buildings.every((b) => b.openReports === 0)).toBe(true);

    expect((await call(`/analytics/summary?estateId=${estate.id}`, otherManager)).status).toBe(403);
    expect((await call(`/analytics/summary?estateId=${estate.id}`, tech)).status).toBe(403);
    expect((await call('/analytics/summary', manager)).status).toBe(400);
    expect(
      (await call(`/analytics/summary?estateId=${estate.id}&from=2025-01-01T00:00:00Z`, manager))
        .status,
    ).toBe(400);
    expect(
      (await call('/analytics/summary?estateId=00000000-0000-4000-8000-000000000000', admin))
        .status,
    ).toBe(404);
  });
});
