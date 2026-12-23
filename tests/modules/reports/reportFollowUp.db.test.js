// A report's follow-up run again (as the recovery sweep does after a restart) with the real
// handlers: nothing is done twice. Calls runReportFollowUp for this file's own reports, not the
// sweep, which would also pick up reports of test files running at the same time.
import { jest, it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import {
  cleanup,
  createEstate,
  createReport,
  createStaff,
  describeDb,
  prisma,
} from '../../helpers/db.js';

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
const { runReportFollowUp, toReportCreatedEvent } =
  await import('../../../src/modules/reports/reportFollowUp.js');

let estate;
let A;
let manager;

const aiAnswer = (dangerFlags) => ({
  attempts: 1,
  result: {
    suggestedCategory: 'SOCKET',
    urgency: dangerFlags.length > 0 ? 'HIGH' : 'LOW',
    dangerFlags,
    confidence: 0.9,
    modelVersion: 't',
  },
});
const dangerAlerts = () =>
  prisma.notification.findMany({ where: { userId: manager.id, type: 'DANGER_FLAG' } });

describeDb('report follow-up, run again', () => {
  beforeAll(async () => {
    ({
      estate,
      buildings: { A },
    } = await createEstate());
    manager = await createStaff('MANAGER', estate.id);
    registerEventHandlers();
  });
  beforeEach(async () => {
    requestTriage.mockReset();
    await prisma.notification.deleteMany({ where: { userId: manager.id } });
  });
  afterAll(() => cleanup(estate.id, [manager.id]));

  it('marks a report sent through the endpoint done once its follow-up has run', async () => {
    requestTriage.mockResolvedValue(aiAnswer([]));

    const res = await request(buildApp())
      .post('/api/v1/public/reports')
      .field('qrToken', A.units[0].qrToken)
      .field('category', 'SOCKET')
      .field('description', 'Socket in the kitchen is loose');
    expect(res.status).toBe(201);
    await drainEventHandlers(10_000);

    const saved = await prisma.report.findFirst({
      where: { estateId: estate.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(saved.followUpDoneAt).toBeInstanceOf(Date);
  });

  it('sends the danger alert and asks the AI once, however often it runs', async () => {
    requestTriage.mockResolvedValue(aiAnswer(['sparks']));
    const report = await createReport({
      building: A,
      unit: A.units[1],
      category: 'SOCKET',
      isPotentiallyDangerous: true,
      keywordFlags: ['sparks'],
    });
    const event = toReportCreatedEvent(report);

    expect(await runReportFollowUp(event)).toBe(true);
    expect(await runReportFollowUp({ ...event, recovered: true })).toBe(true);

    expect(requestTriage).toHaveBeenCalledTimes(1);
    expect(await dangerAlerts()).toHaveLength(1);
    const saved = await prisma.report.findUnique({ where: { id: report.id } });
    expect(saved.followUpDoneAt).toBeInstanceOf(Date);
  });

  it('does not repeat an alert raised by the AI either', async () => {
    requestTriage.mockResolvedValue(aiAnswer(['sparks']));
    const report = await createReport({
      building: A,
      unit: A.units[2],
      category: 'SOCKET',
      description: 'Socket makes a crackling noise',
    });
    const event = toReportCreatedEvent(report);

    await runReportFollowUp(event);
    await runReportFollowUp({ ...event, recovered: true });

    const alerts = await dangerAlerts();
    expect(alerts).toHaveLength(1);
    expect(alerts[0].title).toMatch(/^AI flagged possible danger/);
  });
});
