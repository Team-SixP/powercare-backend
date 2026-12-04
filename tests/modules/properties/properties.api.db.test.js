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
const { default: QRCode } = await import('qrcode');
const { buildApp } = await import('../../../src/app.js');
const { signAccessToken } = await import('../../../src/lib/tokens.js');
const { groupReport } = await import('../../../src/modules/incidents/incidents.service.js');
const { reportUrlFor } = await import('../../../src/modules/properties/properties.service.js');

const app = buildApp();
const call = (method, path, user, body) => {
  const req = request(app)
    [method](`/api/v1${path}`)
    .set('Authorization', `Bearer ${signAccessToken(user).token}`);
  return body === undefined ? req : req.send(body);
};

// Reads an image response as a Buffer.
const binary = (res, done) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(Buffer.from(c)));
  res.on('end', () => done(null, Buffer.concat(chunks)));
};

let admin;
let manager;
let tech;
let otherManager;
let fixture; // estate made by the test helper
let other;
let created; // estate made through the API
const extraUsers = [];

describeDb('estates, buildings and flats', () => {
  beforeAll(async () => {
    fixture = await createEstate();
    other = await createEstate();
    admin = await createStaff('ADMIN');
    manager = await createStaff('MANAGER', fixture.estate.id);
    tech = await createStaff('TECHNICIAN', fixture.estate.id);
    otherManager = await createStaff('MANAGER', other.estate.id);
  });
  // The first PNG encoding under Jest's module loader is slow (seconds, much more when every
  // suite runs at once); do it here, with room to spare, so the QR test only measures our code.
  beforeAll(() => QRCode.toBuffer('warm-up', { type: 'png', width: 600 }), 120_000);
  afterAll(async () => {
    if (created) await cleanup(created.id);
    await cleanup(other.estate.id);
    await cleanup(fixture.estate.id, [
      admin.id,
      manager.id,
      tech.id,
      otherManager.id,
      ...extraUsers,
    ]);
  });

  it('lets an admin create and edit an estate with default settings', async () => {
    const res = await call('post', '/estates', admin, {
      name: 'Test Estate API',
      address: '12 Admiralty Way',
      city: 'Lekki',
      state: 'Lagos',
    });
    expect(res.status).toBe(201);
    created = res.body.data;
    expect(created).toMatchObject({ name: 'Test Estate API', buildingCount: 0, unitCount: 0 });

    const settings = await call('get', `/estates/${created.id}/settings`, admin);
    expect(settings.body.data).toEqual({
      groupingWindowMinutes: 30,
      recurrenceThreshold: 3,
      recurrenceWindowDays: 60,
      gridOutageMinBuildings: 2,
    });

    const renamed = await call('patch', `/estates/${created.id}`, admin, {
      name: 'Test Estate API 2',
    });
    expect(renamed.body.data.name).toBe('Test Estate API 2');
    expect((await call('patch', `/estates/${created.id}`, admin, {})).status).toBe(400);
    expect(
      (
        await call('post', '/estates', manager, {
          name: 'Nope',
          address: 'x x',
          city: 'Jos',
          state: 'Plateau',
        })
      ).status,
    ).toBe(403);
  });

  it('shows staff only the estates they are linked to', async () => {
    const mine = await call('get', '/estates', manager);
    expect(mine.body.data.map((e) => e.id)).toEqual([fixture.estate.id]);
    expect(mine.body.data[0]).toMatchObject({ buildingCount: 3, unitCount: 20 });
    const all = await call('get', '/estates?pageSize=100', admin);
    expect(all.body.data.map((e) => e.id)).toEqual(
      expect.arrayContaining([fixture.estate.id, other.estate.id, created.id]),
    );
    expect((await call('get', `/estates/${other.estate.id}`, manager)).status).toBe(404);
    expect((await call('get', `/estates/${fixture.estate.id}`, tech)).status).toBe(200);
  });

  it('lets a manager change detection settings within limits', async () => {
    const path = `/estates/${fixture.estate.id}/settings`;
    const res = await call('patch', path, manager, { groupingWindowMinutes: 45 });
    expect(res.body.data).toMatchObject({ groupingWindowMinutes: 45, recurrenceThreshold: 3 });
    expect((await call('patch', path, manager, { recurrenceThreshold: 1 })).status).toBe(400);
    expect((await call('patch', path, tech, { recurrenceThreshold: 4 })).status).toBe(403);
    expect(
      (
        await call('patch', `/estates/${other.estate.id}/settings`, manager, {
          recurrenceThreshold: 4,
        })
      ).status,
    ).toBe(404);
  });

  it('links and unlinks staff (admin)', async () => {
    const newTech = await createStaff('TECHNICIAN');
    extraUsers.push(newTech.id);
    const path = `/estates/${fixture.estate.id}/staff`;

    expect((await call('post', path, admin, { userId: newTech.id })).status).toBe(204);
    expect((await call('post', path, admin, { userId: newTech.id })).status).toBe(204);
    const techs = await call('get', `${path}?role=TECHNICIAN`, manager);
    expect(techs.body.data.map((u) => u.id).sort()).toEqual([tech.id, newTech.id].sort());
    expect(techs.body.data[0]).not.toHaveProperty('passwordHash');

    const adminLink = await call('post', path, admin, { userId: admin.id });
    expect(adminLink.body.error.code).toBe('INVALID_STAFF_ROLE');
    expect((await call('post', path, manager, { userId: newTech.id })).status).toBe(403);

    expect((await call('delete', `${path}/${newTech.id}`, admin)).status).toBe(204);
    expect(
      (await call('get', `${path}?role=TECHNICIAN`, manager)).body.data.map((u) => u.id),
    ).toEqual([tech.id]);
  });

  it('adds buildings and flats with fresh QR tokens, sorted naturally', async () => {
    const b = await call('post', `/estates/${created.id}/buildings`, admin, { name: 'Block A' });
    expect(b.status).toBe(201);
    expect(b.body.data).toMatchObject({
      name: 'Block A',
      unitCount: 0,
      qrToken: expect.stringMatching(/^[\w-]{16}$/),
    });
    expect(b.body.data.reportUrl).toBe(`http://localhost:5173/report/${b.body.data.qrToken}`);
    const dup = await call('post', `/estates/${created.id}/buildings`, admin, { name: 'Block A' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('ALREADY_EXISTS');

    const buildingId = b.body.data.id;
    for (const label of ['10', '2', '1']) {
      expect((await call('post', `/buildings/${buildingId}/units`, admin, { label })).status).toBe(
        201,
      );
    }
    expect(
      (await call('post', `/buildings/${buildingId}/units`, admin, { label: '2' })).body.error.code,
    ).toBe('ALREADY_EXISTS');
    const units = await call('get', `/buildings/${buildingId}/units`, admin);
    expect(units.body.data.map((u) => u.label)).toEqual(['1', '2', '10']);
    expect(new Set(units.body.data.map((u) => u.qrToken)).size).toBe(3);

    expect(
      (await call('post', `/estates/${fixture.estate.id}/buildings`, tech, { name: 'Block Z' }))
        .status,
    ).toBe(403);
    expect((await call('get', `/buildings/${buildingId}/units`, manager)).status).toBe(404);
  });

  it("lists a building's flats with open reports and active alerts", async () => {
    const { A } = fixture.buildings;
    await createReport({ building: A, unit: A.units[0] });
    await prisma.recurrenceAlert.create({
      data: {
        unitId: A.units[1].id,
        category: 'SOCKET',
        occurrenceCount: 3,
        windowDays: 60,
        threshold: 3,
        firstOccurrenceAt: new Date(),
        lastOccurrenceAt: new Date(),
      },
    });

    const res = await call('get', `/buildings/${A.id}/units`, tech);
    const byId = Object.fromEntries(res.body.data.map((u) => [u.id, u]));
    expect(byId[A.units[0].id]).toMatchObject({
      openReportCount: 1,
      hasOpenRecurrenceAlert: false,
    });
    expect(byId[A.units[1].id]).toMatchObject({ openReportCount: 0, hasOpenRecurrenceAlert: true });
    const buildings = await call('get', `/estates/${fixture.estate.id}/buildings`, tech);
    expect(buildings.body.data.map((x) => x.name)).toEqual(['Block A', 'Block B', 'Block C']);
  });

  it('serves printable QR codes that open the report page', async () => {
    const unit = fixture.buildings.B.units[0];
    const png = await call('get', `/units/${unit.id}/qr`, manager).buffer(true).parse(binary);
    expect(png.status).toBe(200);
    expect(png.headers['content-type']).toBe('image/png');
    expect(png.headers['content-disposition']).toMatch(
      /filename="qr-test-estate-.*-block-b-1a\.png"/i,
    );
    expect(png.body.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const svg = await call('get', `/units/${unit.id}/qr?format=svg`, manager)
      .buffer(true)
      .parse(binary);
    expect(svg.headers['content-type']).toMatch(/^image\/svg\+xml/);
    const expected = await QRCode.toString(`http://localhost:5173/report/${unit.qrToken}`, {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 2,
    });
    expect(svg.body.toString()).toBe(expected);

    const building = await call('get', `/buildings/${fixture.buildings.B.id}/qr`, tech)
      .buffer(true)
      .parse(binary);
    expect(building.status).toBe(200);
    expect((await call('get', `/units/${unit.id}/qr?format=gif`, manager)).status).toBe(400);
    expect((await call('get', `/units/${unit.id}/qr`, otherManager)).status).toBe(404);
    expect(reportUrlFor('abc', null)).toBeNull();
  }, 30_000);

  it("shows a flat's maintenance history, including incident jobs", async () => {
    const { B } = fixture.buildings;
    const unit = B.units[2];
    const r1 = await createReport({ building: B, unit, category: 'SOCKET' });
    const r2 = await createReport({ building: B, unit });
    const r3 = await createReport({ building: B, unit: B.units[3] });
    await groupReport(r2.id);
    const { incidentId } = await groupReport(r3.id);
    await prisma.assignment.create({
      data: { reportId: r1.id, technicianId: tech.id, assignedById: manager.id },
    });
    await prisma.assignment.create({
      data: { incidentId, technicianId: tech.id, assignedById: manager.id },
    });

    const res = await call('get', `/units/${unit.id}/history`, tech);

    expect(res.status).toBe(200);
    expect(res.body.data.unit).toMatchObject({ id: unit.id, buildingName: 'Block B' });
    expect(res.body.data.reports.map((r) => r.id).sort()).toEqual([r1.id, r2.id].sort());
    expect(res.body.data.jobs.map((j) => j.target.kind).sort()).toEqual(['INCIDENT', 'REPORT']);
    expect(res.body.data.recurrenceAlerts).toEqual([]);
    const neighbour = await call('get', `/units/${B.units[4].id}/history`, tech);
    expect(neighbour.body.data).toMatchObject({ reports: [], jobs: [] });
    expect((await call('get', `/units/${unit.id}/history`, otherManager)).status).toBe(404);
  });
});
