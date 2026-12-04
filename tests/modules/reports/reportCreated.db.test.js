// End to end: a resident's report goes through the real endpoint, then the handlers wired by
// registerEventHandlers() group it, triage it, check recurrence and notify the manager.
import { jest, it, expect, beforeAll, afterAll } from '@jest/globals';
import { cleanup, createEstate, createStaff, describeDb, prisma } from '../../helpers/db.js';

const requestTriage = jest.fn();
jest.unstable_mockModule('../../../src/lib/triageClient.js', () => ({
  requestTriage,
  TriageError: class extends Error {},
  TRIAGE_RETRIES: 2,
}));

const { default: request } = await import('supertest');
const { buildApp } = await import('../../../src/app.js');
const { registerEventHandlers, drainEventHandlers } =
  await import('../../../src/events/register.js');

let estate;
let B;
let manager;

describeDb('report.created handlers, end to end', () => {
  beforeAll(async () => {
    ({
      estate,
      buildings: { B },
    } = await createEstate());
    manager = await createStaff('MANAGER', estate.id);
    registerEventHandlers();
  });
  afterAll(() => cleanup(estate.id, [manager.id]));

  it('groups 3 Block B outage reports, triages them and alerts the manager', async () => {
    requestTriage.mockResolvedValue({
      attempts: 1,
      result: {
        suggestedCategory: 'NO_POWER',
        urgency: 'MEDIUM',
        dangerFlags: [],
        confidence: 0.8,
        modelVersion: 't',
      },
    });
    const app = buildApp();

    const responses = await Promise.all(
      B.units
        .slice(0, 3)
        .map((unit) =>
          request(app)
            .post('/api/v1/public/reports')
            .field('qrToken', unit.qrToken)
            .field('category', 'NO_POWER')
            .field('description', 'No light since 7pm'),
        ),
    );
    expect(responses.map((r) => r.status)).toEqual([201, 201, 201]);
    await drainEventHandlers(10_000);

    const incidents = await prisma.incident.findMany({ where: { estateId: estate.id } });
    expect(incidents).toHaveLength(1);
    expect(incidents[0]).toMatchObject({
      type: 'BUILDING_FAULT',
      reportCount: 3,
      affectedUnitCount: 3,
    });

    const triage = await prisma.triageResult.findMany({
      where: { report: { estateId: estate.id } },
    });
    expect(triage.map((t) => t.status)).toEqual(['COMPLETED', 'COMPLETED', 'COMPLETED']);

    const inbox = await prisma.notification.findMany({ where: { userId: manager.id } });
    expect(inbox.map((n) => n.type).sort()).toEqual(['INCIDENT_CREATED', 'INCIDENT_UPDATED']);
  });

  it('still saves the report when the AI is down', async () => {
    requestTriage.mockRejectedValue(
      Object.assign(new Error('Timed out after 5000 ms'), { attempts: 3 }),
    );
    const app = buildApp();

    const res = await request(app)
      .post('/api/v1/public/reports')
      .field('qrToken', B.units[5].qrToken)
      .field('category', 'SOCKET')
      .field('description', 'Socket is sparking and there is a burning smell');
    await drainEventHandlers(10_000);

    expect(res.status).toBe(201);
    expect(res.body.data.isPotentiallyDangerous).toBe(true);
    const saved = await prisma.report.findFirst({
      where: { estateId: estate.id, category: 'SOCKET' },
      include: { triage: true },
    });
    expect(saved.triage).toMatchObject({ status: 'FAILED', attempts: 3 });
    const danger = await prisma.notification.findMany({
      where: { userId: manager.id, type: 'DANGER_FLAG' },
    });
    expect(danger).toHaveLength(1);
  });
});
