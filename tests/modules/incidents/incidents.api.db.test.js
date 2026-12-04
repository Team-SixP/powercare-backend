import { it, expect, beforeAll, afterAll } from '@jest/globals';
import {
  cleanup,
  createEstate,
  createReport,
  createStaff,
  describeDb,
  prisma,
} from '../../helpers/db.js';

const { default: request } = await import('supertest');
const { buildApp } = await import('../../../src/app.js');
const { signAccessToken } = await import('../../../src/lib/tokens.js');
const { groupReport } = await import('../../../src/modules/incidents/incidents.service.js');

const app = buildApp();
const auth = (user) => `Bearer ${signAccessToken(user).token}`;
const api = (method, path, user) =>
  request(app)[method](`/api/v1/incidents${path}`).set('Authorization', auth(user));

let estate;
let otherEstate;
let B;
let manager;
let technician;
let otherManager;
let admin;
let incidentId;

describeDb('incidents endpoints', () => {
  beforeAll(async () => {
    ({
      estate,
      buildings: { B },
    } = await createEstate());
    ({ estate: otherEstate } = await createEstate());
    manager = await createStaff('MANAGER', estate.id);
    technician = await createStaff('TECHNICIAN', estate.id);
    otherManager = await createStaff('MANAGER', otherEstate.id);
    admin = await createStaff('ADMIN');
    const reports = [
      await createReport({ building: B, unit: B.units[0] }),
      await createReport({ building: B, unit: B.units[1] }),
      await createReport({
        building: B,
        unit: B.units[2],
        isPotentiallyDangerous: true,
        keywordFlags: ['smoke'],
      }),
    ];
    for (const r of reports) ({ incidentId } = await groupReport(r.id));
  });
  afterAll(async () => {
    await cleanup(otherEstate.id);
    await cleanup(estate.id, [manager.id, technician.id, otherManager.id, admin.id]);
  });

  it('requires a staff login', async () => {
    expect((await request(app).get('/api/v1/incidents')).status).toBe(401);
  });

  it('lists the incidents of the estates a manager is linked to', async () => {
    const res = await api('get', '', manager);

    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ page: 1, pageSize: 20, total: 1, totalPages: 1 });
    expect(res.body.data[0]).toMatchObject({
      id: incidentId,
      reference: expect.stringMatching(/^INC-\d{6}$/),
      title: 'Power outage — Block B',
      type: 'BUILDING_FAULT',
      typeSource: 'SYSTEM',
      status: 'REPORTED',
      severity: null,
      building: { id: B.id, name: 'Block B' },
      reportCount: 3,
      affectedUnitCount: 3,
      hasDangerousReports: true,
    });
  });

  it('hides other estates, and refuses to filter on one', async () => {
    expect((await api('get', '', otherManager)).body.data).toEqual([]);
    const res = await api('get', `?estateId=${estate.id}`, otherManager);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('lets admins see every estate', async () => {
    const res = await api('get', `?estateId=${estate.id}`, admin);
    expect(res.body.data.map((i) => i.id)).toEqual([incidentId]);
  });

  it('filters by status list and type, and validates them', async () => {
    expect((await api('get', '?status=ASSIGNED,IN_PROGRESS', manager)).body.data).toEqual([]);
    expect(
      (await api('get', '?status=REPORTED&type=BUILDING_FAULT', manager)).body.data,
    ).toHaveLength(1);
    const bad = await api('get', '?status=REPORTED,DONE', manager);
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns the details: reports, flats, history', async () => {
    const res = await api('get', `/${incidentId}`, technician);

    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.reports).toHaveLength(3);
    expect(d.reports[2]).toMatchObject({
      reference: expect.stringMatching(/^PCN-/),
      isPotentiallyDangerous: true,
      keywordFlags: ['smoke'],
      triageStatus: 'PENDING',
      suggestedSeverity: null,
      incident: { id: incidentId },
      location: { buildingName: 'Block B', unitLabel: B.units[2].label },
    });
    expect(d.reports[0]).not.toHaveProperty('reporterPhone');
    expect(d.affectedBuildings).toEqual([{ id: B.id, name: 'Block B' }]);
    expect(d.affectedUnits).toHaveLength(3);
    expect(d.statusHistory).toEqual([
      expect.objectContaining({ fromStatus: null, toStatus: 'REPORTED', changedBy: null }),
    ]);
    expect(d.assignments).toEqual([]);
  });

  it('answers 404 for an incident in another estate or that does not exist', async () => {
    expect((await api('get', `/${incidentId}`, otherManager)).status).toBe(404);
    expect((await api('get', '/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', manager)).status).toBe(404);
  });

  it('lets a manager correct the type, and records who did it', async () => {
    expect(
      (await api('patch', `/${incidentId}/type`, technician).send({ type: 'GRID_OUTAGE' })).status,
    ).toBe(403);

    const res = await api('patch', `/${incidentId}/type`, manager).send({ type: 'GRID_OUTAGE' });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      type: 'GRID_OUTAGE',
      typeSource: 'MANAGER',
      title: `Grid outage — ${estate.name}`,
      classifiedBy: { id: manager.id, fullName: 'Test MANAGER' },
    });
    await api('patch', `/${incidentId}/type`, manager).send({ type: 'BUILDING_FAULT' });
  });

  it('lets a technician confirm severity without touching the reports', async () => {
    const res = await api('patch', `/${incidentId}/severity`, technician).send({
      severity: 'HIGH',
      note: 'Feeder cable is overheating',
    });

    expect(res.status).toBe(200);
    expect(res.body.data.severity).toBe('HIGH');
    expect(res.body.data.severityNote).toBe('Feeder cable is overheating');
    expect(res.body.data.reports.every((r) => r.confirmedSeverity === null)).toBe(true);
    expect(
      (await api('patch', `/${incidentId}/severity`, manager).send({ severity: 'BAD' })).status,
    ).toBe(400);
  });

  it('moves one step at a time, and the reports follow', async () => {
    const skip = await api('patch', `/${incidentId}/status`, manager).send({ status: 'RESOLVED' });
    expect(skip.status).toBe(409);
    expect(skip.body.error).toEqual({
      code: 'INVALID_STATUS_TRANSITION',
      message: 'Cannot move from REPORTED to RESOLVED',
    });
    expect(
      (await api('patch', `/${incidentId}/status`, technician).send({ status: 'ASSIGNED' })).status,
    ).toBe(403);

    for (const status of ['ASSIGNED', 'IN_PROGRESS']) {
      const res = await api('patch', `/${incidentId}/status`, manager).send({ status });
      expect(res.status).toBe(200);
      expect(res.body.data.reports.map((r) => r.status)).toEqual([status, status, status]);
    }
    const res = await api('patch', `/${incidentId}/status`, manager).send({
      status: 'RESOLVED',
      note: 'Feeder fuse replaced',
    });

    expect(res.body.data).toMatchObject({ status: 'RESOLVED', resolvedAt: expect.any(String) });
    expect(res.body.data.statusHistory.at(-1)).toMatchObject({
      fromStatus: 'IN_PROGRESS',
      toStatus: 'RESOLVED',
      note: 'Feeder fuse replaced',
      changedBy: { id: manager.id },
    });
    const reports = await prisma.report.findMany({
      where: { incidentId },
      include: { statusHistory: { orderBy: { createdAt: 'asc' } } },
    });
    for (const r of reports) {
      expect(r).toMatchObject({ status: 'RESOLVED', resolvedAt: expect.any(Date) });
      expect(r.statusHistory.map((h) => h.toStatus)).toEqual([
        'REPORTED',
        'ASSIGNED',
        'IN_PROGRESS',
        'RESOLVED',
      ]);
    }
    expect(
      (await api('patch', `/${incidentId}/status`, manager).send({ status: 'RESOLVED' })).status,
    ).toBe(409);
  });
});
