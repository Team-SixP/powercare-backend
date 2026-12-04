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
const { checkRecurrence } = await import('../../../src/modules/recurrence/recurrence.service.js');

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
let manager;
let tech;
let otherManager;
let alertId;

async function repeat(unit, times, category = 'BREAKER_TRIPPING') {
  let last;
  for (let i = times; i > 0; i--) {
    const r = await createReport({ building: A, unit, category, createdAt: daysAgo(i) });
    last = await checkRecurrence(r.id);
  }
  return last;
}

describeDb('recurrence alerts', () => {
  beforeAll(async () => {
    ({
      estate,
      buildings: { A },
    } = await createEstate({ recurrenceThreshold: 3, recurrenceWindowDays: 30 }));
    ({ estate: otherEstate } = await createEstate());
    manager = await createStaff('MANAGER', estate.id);
    tech = await createStaff('TECHNICIAN', estate.id);
    otherManager = await createStaff('MANAGER', otherEstate.id);
    ({ alertId } = await repeat(A.units[0], 3));
    await repeat(A.units[1], 4, 'SOCKET');
  });
  afterAll(async () => {
    await cleanup(otherEstate.id);
    await cleanup(estate.id, [manager.id, tech.id, otherManager.id]);
  });

  it('lists open alerts for the estate staff', async () => {
    const res = await call('get', '/recurrence-alerts', manager);

    expect(res.status).toBe(200);
    expect(res.body.meta.total).toBe(2);
    expect(res.body.data.find((a) => a.id === alertId)).toMatchObject({
      unit: { id: A.units[0].id, buildingName: 'Block A' },
      category: 'BREAKER_TRIPPING',
      occurrenceCount: 3,
      threshold: 3,
      status: 'OPEN',
      note: null,
    });
    expect((await call('get', '/recurrence-alerts', otherManager)).body.data).toEqual([]);
    expect(
      (await call('get', `/recurrence-alerts?estateId=${estate.id}`, otherManager)).status,
    ).toBe(403);
    expect((await call('get', '/recurrence-alerts', tech)).status).toBe(403);
  });

  it('moves an alert forward only, recording who acknowledged it', async () => {
    const ack = await call('patch', `/recurrence-alerts/${alertId}`, manager, {
      status: 'ACKNOWLEDGED',
    });
    expect(ack.status).toBe(200);
    expect(ack.body.data).toMatchObject({
      status: 'ACKNOWLEDGED',
      acknowledgedBy: { id: manager.id },
      acknowledgedAt: expect.any(String),
    });

    const sched = await call('patch', `/recurrence-alerts/${alertId}`, manager, {
      status: 'INSPECTION_SCHEDULED',
      note: 'Electrician on Friday 10am',
    });
    expect(sched.body.data).toMatchObject({
      status: 'INSPECTION_SCHEDULED',
      note: 'Electrician on Friday 10am',
    });

    const back = await call('patch', `/recurrence-alerts/${alertId}`, manager, {
      status: 'ACKNOWLEDGED',
    });
    expect(back.status).toBe(409);
    expect(back.body.error).toEqual({
      code: 'INVALID_STATUS_TRANSITION',
      message: 'Cannot move from INSPECTION_SCHEDULED to ACKNOWLEDGED',
    });
    expect(
      (await call('patch', `/recurrence-alerts/${alertId}`, manager, { status: 'OPEN' })).status,
    ).toBe(400);
    expect(
      (await call('patch', `/recurrence-alerts/${alertId}`, otherManager, { status: 'CLOSED' }))
        .status,
    ).toBe(404);

    const open = await call('get', '/recurrence-alerts', manager);
    expect(open.body.data.map((a) => a.id)).not.toContain(alertId);
    const scheduled = await call('get', '/recurrence-alerts?status=INSPECTION_SCHEDULED', manager);
    expect(scheduled.body.data.map((a) => a.id)).toEqual([alertId]);
  });

  it('opens a new alert if the fault repeats after closing', async () => {
    const closed = await call('patch', `/recurrence-alerts/${alertId}`, manager, {
      status: 'CLOSED',
      note: 'Rewired the breaker panel',
    });
    expect(closed.body.data).toMatchObject({
      status: 'CLOSED',
      acknowledgedBy: { id: manager.id },
    });

    const again = await createReport({
      building: A,
      unit: A.units[0],
      category: 'BREAKER_TRIPPING',
    });
    const result = await checkRecurrence(again.id);

    expect(result).toMatchObject({ created: true, occurrenceCount: 4 });
    expect(result.alertId).not.toBe(alertId);
    expect(
      await prisma.recurrenceAlert.count({
        where: { unitId: A.units[0].id, category: 'BREAKER_TRIPPING' },
      }),
    ).toBe(2);
  });
});
