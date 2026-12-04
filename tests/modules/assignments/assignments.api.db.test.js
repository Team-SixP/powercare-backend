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
const { registerEventHandlers, drainEventHandlers } =
  await import('../../../src/events/register.js');

const app = buildApp();
const auth = (user) => `Bearer ${signAccessToken(user).token}`;
const call = (method, path, user, body) => {
  const req = request(app)[method](`/api/v1${path}`).set('Authorization', auth(user));
  return body === undefined ? req : req.send(body);
};
const inbox = async (user) => {
  await drainEventHandlers(5000);
  return prisma.notification.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'asc' },
  });
};

let estate;
let otherEstate;
let B;
let manager;
let tech1;
let tech2;
let outsider;
let otherManager;
let incidentId;
let groupedReportId;
let socketReport;

describeDb('jobs (assignments)', () => {
  beforeAll(async () => {
    registerEventHandlers();
    ({
      estate,
      buildings: { B },
    } = await createEstate());
    ({ estate: otherEstate } = await createEstate());
    manager = await createStaff('MANAGER', estate.id);
    tech1 = await createStaff('TECHNICIAN', estate.id);
    tech2 = await createStaff('TECHNICIAN', estate.id);
    outsider = await createStaff('TECHNICIAN', otherEstate.id);
    otherManager = await createStaff('MANAGER', otherEstate.id);
    const r1 = await createReport({ building: B, unit: B.units[0] });
    const r2 = await createReport({ building: B, unit: B.units[1] });
    await groupReport(r1.id);
    ({ incidentId } = await groupReport(r2.id));
    groupedReportId = r1.id;
    socketReport = await createReport({ building: B, unit: B.units[3], category: 'SOCKET' });
  });
  afterAll(async () => {
    await drainEventHandlers(5000);
    await cleanup(otherEstate.id);
    await cleanup(estate.id, [manager.id, tech1.id, tech2.id, outsider.id, otherManager.id]);
  });

  it('lists the estate technicians with their open jobs', async () => {
    const res = await call('get', `/estates/${estate.id}/technicians`, manager);

    expect(res.status).toBe(200);
    expect(res.body.data.map((t) => t.id).sort()).toEqual([tech1.id, tech2.id].sort());
    expect(res.body.data[0]).toMatchObject({ fullName: 'Test TECHNICIAN', openJobs: 0 });
    expect((await call('get', `/estates/${estate.id}/technicians`, otherManager)).status).toBe(404);
    expect((await call('get', `/estates/${estate.id}/technicians`, tech1)).status).toBe(403);
  });

  it('validates who and what can be assigned', async () => {
    const both = await call('post', '/assignments', manager, {
      incidentId,
      reportId: socketReport.id,
      technicianId: tech1.id,
    });
    expect(both.status).toBe(400);

    const wrongEstate = await call('post', '/assignments', manager, {
      incidentId,
      technicianId: outsider.id,
    });
    expect(wrongEstate.body.error.code).toBe('TECHNICIAN_NOT_IN_ESTATE');

    const grouped = await call('post', '/assignments', manager, {
      reportId: groupedReportId,
      technicianId: tech1.id,
    });
    expect(grouped.status).toBe(409);
    expect(grouped.body.error.code).toBe('REPORT_MANAGED_BY_INCIDENT');

    expect(
      (await call('post', '/assignments', tech1, { incidentId, technicianId: tech1.id })).status,
    ).toBe(403);
    expect(
      (await call('post', '/assignments', otherManager, { incidentId, technicianId: outsider.id }))
        .status,
    ).toBe(404);
  });

  it('runs a job from assignment to manager confirmation', async () => {
    // Assign
    const created = await call('post', '/assignments', manager, {
      incidentId,
      technicianId: tech1.id,
      note: 'Check the feeder pillar first',
    });
    expect(created.status).toBe(201);
    const job = created.body.data;
    expect(job).toMatchObject({
      state: 'ASSIGNED',
      isActive: true,
      note: 'Check the feeder pillar first',
      technician: { id: tech1.id },
      assignedBy: { id: manager.id },
      target: {
        kind: 'INCIDENT',
        id: incidentId,
        status: 'ASSIGNED',
        title: 'Power outage — Block B',
      },
      confirmedAt: null,
      sentBackReason: null,
    });
    const reports = () =>
      prisma.report.findMany({ where: { incidentId }, select: { status: true, resolvedAt: true } });
    expect((await reports()).map((r) => r.status)).toEqual(['ASSIGNED', 'ASSIGNED']);
    expect((await inbox(tech1)).map((n) => [n.type, n.title])).toEqual([
      ['ASSIGNMENT', 'New job assigned to you'],
    ]);
    const again = await call('post', '/assignments', manager, {
      incidentId,
      technicianId: tech1.id,
    });
    expect(again.body.error.code).toBe('TARGET_ALREADY_ASSIGNED');

    // Only the assigned technician, and in order
    expect((await call('post', `/assignments/${job.id}/start`, tech2)).status).toBe(404);
    const early = await call('post', `/assignments/${job.id}/complete`, tech1, {
      workDone: 'Fixed it',
    });
    expect(early.status).toBe(409);
    expect(early.body.error).toEqual({ code: 'INVALID_JOB_STATE', message: 'Start the job first' });

    const started = await call('post', `/assignments/${job.id}/start`, tech1, { note: 'On site' });
    expect(started.body.data).toMatchObject({
      state: 'IN_PROGRESS',
      target: { status: 'IN_PROGRESS' },
    });
    expect((await call('post', `/assignments/${job.id}/start`, tech1)).status).toBe(409);
    expect((await call('post', `/assignments/${job.id}/confirm`, manager)).status).toBe(409);

    // Done → waits for the manager; residents still see In progress
    const done = await call('post', `/assignments/${job.id}/complete`, tech1, {
      workDone: 'Replaced the 63A fuse on the feeder pillar',
    });
    expect(done.body.data).toMatchObject({
      state: 'AWAITING_CONFIRMATION',
      workDone: 'Replaced the 63A fuse on the feeder pillar',
      target: { status: 'IN_PROGRESS' },
    });
    expect((await reports()).map((r) => r.status)).toEqual(['IN_PROGRESS', 'IN_PROGRESS']);
    const managerInbox = await inbox(manager);
    expect(managerInbox.at(-1)).toMatchObject({
      type: 'JOB_COMPLETED',
      title: 'Please confirm: Test TECHNICIAN finished a job',
      data: { assignmentId: job.id, incidentId },
    });
    const waiting = await call('get', '/assignments?state=AWAITING_CONFIRMATION', manager);
    expect(waiting.body.data.map((j) => j.id)).toEqual([job.id]);

    // Sent back
    expect(
      (await call('post', `/assignments/${job.id}/send-back`, manager, { reason: 'no' })).status,
    ).toBe(400);
    const back = await call('post', `/assignments/${job.id}/send-back`, manager, {
      reason: 'Flats 3A and 3B still have no power',
    });
    expect(back.body.data).toMatchObject({
      state: 'IN_PROGRESS',
      completedAt: null,
      sentBackReason: 'Flats 3A and 3B still have no power',
      sentBackAt: expect.any(String),
    });
    expect((await inbox(tech1)).at(-1)).toMatchObject({ type: 'JOB_SENT_BACK' });

    // Done again → confirmed → resolved
    await call('post', `/assignments/${job.id}/complete`, tech1, {
      workDone: 'Fixed the riser phase too',
    });
    const mine = await call('get', '/assignments/mine', tech1);
    expect(mine.body.data.map((j) => [j.id, j.state])).toEqual([[job.id, 'AWAITING_CONFIRMATION']]);

    const confirmed = await call('post', `/assignments/${job.id}/confirm`, manager);
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.data).toMatchObject({
      state: 'CONFIRMED',
      confirmedBy: { id: manager.id },
      confirmedAt: expect.any(String),
      target: { status: 'RESOLVED' },
    });
    for (const r of await reports())
      expect(r).toMatchObject({ status: 'RESOLVED', resolvedAt: expect.any(Date) });
    expect((await inbox(tech1)).at(-1)).toMatchObject({
      type: 'STATUS_CHANGE',
      title: 'Job confirmed and resolved',
    });
    expect((await call('get', '/assignments/mine', tech1)).body.data).toEqual([]);
    expect((await call('get', '/assignments/mine?state=CONFIRMED', tech1)).body.data).toHaveLength(
      1,
    );

    const incident = await call('get', `/incidents/${incidentId}`, manager);
    expect(incident.body.data.assignments.map((a) => a.state)).toEqual(['CONFIRMED']);
    expect(incident.body.data.statusHistory.map((h) => h.toStatus)).toEqual([
      'REPORTED',
      'ASSIGNED',
      'IN_PROGRESS',
      'RESOLVED',
    ]);

    const resolved = await call('post', '/assignments', manager, {
      incidentId,
      technicianId: tech2.id,
    });
    expect(resolved.status).toBe(409);
  });

  it('reassigns a single report, closing the previous job and telling its technician', async () => {
    const first = await call('post', '/assignments', manager, {
      reportId: socketReport.id,
      technicianId: tech1.id,
    });
    await call('post', `/assignments/${first.body.data.id}/start`, tech1);
    const second = await call('post', '/assignments', manager, {
      reportId: socketReport.id,
      technicianId: tech2.id,
      reassignReason: 'No update after 3 hours',
    });

    expect(second.status).toBe(201);
    expect(second.body.data).toMatchObject({
      state: 'ASSIGNED',
      target: { kind: 'REPORT', status: 'IN_PROGRESS' },
    });
    expect(second.body.data.target.title).toBe(`Socket — Block B, Flat ${B.units[3].label}`);
    const old = await call('get', `/assignments/${first.body.data.id}`, manager);
    expect(old.body.data).toMatchObject({
      state: 'REASSIGNED',
      isActive: false,
      reassignedAt: expect.any(String),
      reassignedReason: 'No update after 3 hours',
    });
    const stale = await call('post', `/assignments/${first.body.data.id}/complete`, tech1, {
      workDone: 'Changed the socket',
    });
    expect(stale.body.error).toEqual({
      code: 'INVALID_JOB_STATE',
      message: 'This job was reassigned to someone else',
    });
    const told = (await inbox(tech1)).at(-1);
    expect(told).toMatchObject({
      type: 'JOB_REASSIGNED',
      title: 'Job reassigned: you no longer need to work on it',
      data: { assignmentId: first.body.data.id, reportId: socketReport.id },
    });
    expect(told.body).toMatch(/· Reason: No update after 3 hours$/);
    expect((await inbox(tech2)).at(-1)).toMatchObject({ type: 'ASSIGNMENT' });

    // The new technician carries on from In progress.
    const started = await call('post', `/assignments/${second.body.data.id}/start`, tech2);
    expect(started.body.data).toMatchObject({
      state: 'IN_PROGRESS',
      target: { status: 'IN_PROGRESS' },
    });

    const techs = await call('get', `/estates/${estate.id}/technicians`, manager);
    expect(Object.fromEntries(techs.body.data.map((t) => [t.id, t.openJobs]))).toEqual({
      [tech1.id]: 0,
      [tech2.id]: 1,
    });
  });

  it('keeps one active job when two managers assign at the same moment', async () => {
    const report = await createReport({ building: B, unit: B.units[4], category: 'SWITCH' });

    const results = await Promise.all(
      [tech1, tech2].map((t) =>
        call('post', '/assignments', manager, { reportId: report.id, technicianId: t.id }),
      ),
    );

    expect(results.some((r) => r.status === 201)).toBe(true);
    results
      .filter((r) => r.status !== 201)
      .forEach((r) => expect(r.body.error.code).toBe('TARGET_ALREADY_ASSIGNED'));
    expect(await prisma.assignment.count({ where: { reportId: report.id, isActive: true } })).toBe(
      1,
    );
  });

  it('shows jobs only to the right people', async () => {
    const list = await call('get', '/assignments', manager);
    expect(list.body.meta.total).toBeGreaterThanOrEqual(3);
    expect((await call('get', '/assignments', otherManager)).body.data).toEqual([]);
    expect((await call('get', '/assignments', tech1)).status).toBe(403);
    expect(
      (
        await call('get', `/assignments?technicianId=${tech2.id}&state=ASSIGNED`, manager)
      ).body.data.every((j) => j.technician.id === tech2.id),
    ).toBe(true);

    const job = list.body.data.find((j) => j.technician.id === tech2.id);
    expect((await call('get', `/assignments/${job.id}`, tech2)).status).toBe(200);
    expect((await call('get', `/assignments/${job.id}`, tech1)).status).toBe(404);
    expect((await call('get', `/assignments/${job.id}`, otherManager)).status).toBe(404);
    expect((await call('get', '/assignments/mine', manager)).status).toBe(403);
  });
});
