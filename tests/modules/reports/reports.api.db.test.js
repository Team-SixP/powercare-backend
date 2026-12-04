import { it, expect, beforeAll, afterAll } from '@jest/globals';
import {
  cleanup,
  createEstate,
  createReport,
  createStaff,
  describeDb,
  minutesAgo,
  prisma,
} from '../../helpers/db.js';

const { default: request } = await import('supertest');
const { buildApp } = await import('../../../src/app.js');
const { signAccessToken } = await import('../../../src/lib/tokens.js');
const { groupReport } = await import('../../../src/modules/incidents/incidents.service.js');

const app = buildApp();
const call = (method, path, user, body) => {
  const req = request(app)
    [method](`/api/v1${path}`)
    .set('Authorization', `Bearer ${signAccessToken(user).token}`);
  return body === undefined ? req : req.send(body);
};

let estate;
let otherEstate;
let A;
let B;
let manager;
let tech;
let otherManager;
let socket;
let spark;
let grouped;

describeDb('staff reports', () => {
  beforeAll(async () => {
    ({
      estate,
      buildings: { A, B },
    } = await createEstate());
    ({ estate: otherEstate } = await createEstate());
    manager = await createStaff('MANAGER', estate.id);
    tech = await createStaff('TECHNICIAN', estate.id);
    otherManager = await createStaff('MANAGER', otherEstate.id);
    socket = await createReport({
      building: A,
      unit: A.units[0],
      category: 'SOCKET',
      createdAt: minutesAgo(30),
    });
    spark = await createReport({
      building: A,
      unit: A.units[1],
      category: 'SPARKS_OR_SMOKE',
      description: 'Sparks from the meter',
      isPotentiallyDangerous: true,
      keywordFlags: ['sparks'],
      createdAt: minutesAgo(20),
    });
    grouped = await createReport({ building: B, unit: B.units[0], createdAt: minutesAgo(10) });
    await groupReport(grouped.id);
    await prisma.report.update({
      where: { id: socket.id },
      data: { reporterName: 'Tunde', reporterPhone: '08031234567' },
    });
  });
  afterAll(async () => {
    await cleanup(otherEstate.id);
    await cleanup(estate.id, [manager.id, tech.id, otherManager.id]);
  });

  it('lists reports newest first with filters', async () => {
    const all = await call('get', '/reports', manager);
    expect(all.status).toBe(200);
    expect(all.body.data.map((r) => r.id)).toEqual([grouped.id, spark.id, socket.id]);
    expect(all.body.meta).toMatchObject({ page: 1, total: 3 });
    expect(all.body.data[0]).not.toHaveProperty('reporterPhone');

    const ids = async (q) =>
      (await call('get', `/reports?${q}`, manager)).body.data.map((r) => r.id);
    expect(await ids('dangerous=true&status=REPORTED')).toEqual([spark.id]);
    expect(await ids(`buildingId=${A.id}&category=SOCKET`)).toEqual([socket.id]);
    expect(await ids(`unitId=${A.units[1].id}`)).toEqual([spark.id]);
    expect(
      await ids(
        `incidentId=${(await prisma.report.findUnique({ where: { id: grouped.id } })).incidentId}`,
      ),
    ).toEqual([grouped.id]);
    expect(await ids(`from=${encodeURIComponent(minutesAgo(25).toISOString())}`)).toEqual([
      grouped.id,
      spark.id,
    ]);
    expect(await ids('status=RESOLVED,ASSIGNED')).toEqual([]);

    expect((await call('get', '/reports?status=DONE', manager)).status).toBe(400);
    expect((await call('get', `/reports?estateId=${estate.id}`, otherManager)).status).toBe(403);
    expect((await call('get', '/reports', otherManager)).body.data).toEqual([]);
    expect((await call('get', '/reports', tech)).body.meta.total).toBe(3);
  });

  it('shows the full report to staff of the estate only', async () => {
    const res = await call('get', `/reports/${socket.id}`, tech);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: socket.id,
      reporterName: 'Tunde',
      reporterPhone: '08031234567',
      photos: [],
      triage: { status: 'PENDING', suggestedSeverity: null, dangerFlags: [] },
      severityConfirmedBy: null,
      statusHistory: [{ fromStatus: null, toStatus: 'REPORTED' }],
      assignments: [],
    });
    expect(res.body.data).not.toHaveProperty('trackingCodeHash');
    expect((await call('get', `/reports/${socket.id}`, otherManager)).status).toBe(404);
  });

  it('moves a single report but not one inside an incident', async () => {
    const res = await call('patch', `/reports/${socket.id}/status`, manager, {
      status: 'ASSIGNED',
      note: 'Told the electrician by phone',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ASSIGNED');
    expect(res.body.data.statusHistory.at(-1)).toMatchObject({
      fromStatus: 'REPORTED',
      toStatus: 'ASSIGNED',
      note: 'Told the electrician by phone',
      changedBy: { id: manager.id },
    });

    const skip = await call('patch', `/reports/${socket.id}/status`, manager, {
      status: 'REPORTED',
    });
    expect(skip.body.error.code).toBe('INVALID_STATUS_TRANSITION');
    const inIncident = await call('patch', `/reports/${grouped.id}/status`, manager, {
      status: 'ASSIGNED',
    });
    expect(inIncident.body.error.code).toBe('REPORT_MANAGED_BY_INCIDENT');
    expect(
      (await call('patch', `/reports/${spark.id}/status`, tech, { status: 'ASSIGNED' })).status,
    ).toBe(403);
  });

  it('records the human severity without touching the AI suggestion', async () => {
    await prisma.triageResult.update({
      where: { reportId: spark.id },
      data: { status: 'COMPLETED', suggestedSeverity: 'MEDIUM', completedAt: new Date() },
    });

    const res = await call('patch', `/reports/${spark.id}/severity`, tech, {
      severity: 'CRITICAL',
      note: 'Meter is scorched',
    });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      confirmedSeverity: 'CRITICAL',
      severityNote: 'Meter is scorched',
      severityConfirmedBy: { id: tech.id },
      severityConfirmedAt: expect.any(String),
      suggestedSeverity: 'MEDIUM',
      triage: { suggestedSeverity: 'MEDIUM' },
    });
    expect(
      (await call('patch', `/reports/${spark.id}/severity`, tech, { severity: 'HUGE' })).status,
    ).toBe(400);
  });
});
