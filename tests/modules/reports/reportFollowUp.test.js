// The follow-up bookkeeping, with Prisma mocked: when a report counts as done, and what the
// recovery sweep picks up. reportFollowUp.db.test.js runs it against the database.
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

const prisma = { report: { updateMany: jest.fn(), findMany: jest.fn() } };
jest.unstable_mockModule('../../../src/config/prisma.js', () => ({ prisma }));

const { EVENTS, emitAndWait, eventBus, trackRun } = await import('../../../src/events/eventBus.js');
const followUp = await import('../../../src/modules/reports/reportFollowUp.js');

const report = {
  id: 'r-1',
  estateId: 'e-1',
  buildingId: 'b-1',
  unitId: null,
  category: 'SOCKET',
  isPotentiallyDangerous: true,
  keywordFlags: ['sparks'],
  createdAt: new Date('2026-12-23T08:00:00Z'),
};
const event = followUp.toReportCreatedEvent(report);

/** A handler the way register.js wraps them: a tracked run that resolves to success. */
const handler = (eventName, fn) =>
  eventBus.on(eventName, (payload) => trackRun(Promise.resolve().then(() => fn(payload))));

const markedDone = () =>
  prisma.report.updateMany.mock.calls.filter(([args]) => args.data.followUpDoneAt);

beforeEach(() => {
  jest.clearAllMocks();
  prisma.report.updateMany.mockResolvedValue({ count: 1 });
  prisma.report.findMany.mockResolvedValue([]);
});
afterEach(() => eventBus.removeAllListeners());

describe('runReportFollowUp', () => {
  it('marks the report done once every handler has finished', async () => {
    handler(EVENTS.REPORT_CREATED, () => true);
    handler(EVENTS.REPORT_CREATED, () => true);

    expect(await followUp.runReportFollowUp(event)).toBe(true);

    expect(prisma.report.updateMany).toHaveBeenCalledWith({
      where: { id: 'r-1' },
      data: { followUpDoneAt: expect.any(Date) },
    });
  });

  it('leaves it for the recovery sweep when a handler failed', async () => {
    handler(EVENTS.REPORT_CREATED, () => true);
    handler(EVENTS.REPORT_CREATED, () => false);

    expect(await followUp.runReportFollowUp(event)).toBe(false);

    expect(markedDone()).toHaveLength(0);
  });

  it('waits for the work a handler sets off (grouping → incident alert)', async () => {
    const order = [];
    handler(EVENTS.REPORT_CREATED, async () => {
      await emitAndWait(EVENTS.INCIDENT_CREATED, {});
      order.push('grouping');
      return true;
    });
    handler(EVENTS.INCIDENT_CREATED, async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      order.push('incident alert');
      return true;
    });
    prisma.report.updateMany.mockImplementation(async () => {
      order.push('marked done');
      return { count: 1 };
    });

    await followUp.runReportFollowUp(event);

    expect(order).toEqual(['incident alert', 'grouping', 'marked done']);
  });

  it('never throws, even when the database is down', async () => {
    handler(EVENTS.REPORT_CREATED, () => true);
    prisma.report.updateMany.mockRejectedValue(new Error('connection lost'));

    await expect(followUp.runReportFollowUp(event)).resolves.toBe(false);
  });

  it('does not run the same report twice at once', async () => {
    let release;
    handler(EVENTS.REPORT_CREATED, () => new Promise((resolve) => (release = resolve)));

    const first = followUp.runReportFollowUp(event);
    expect(await followUp.runReportFollowUp(event)).toBe(false);
    release(true);

    expect(await first).toBe(true);
  });
});

describe('recoverReportFollowUps', () => {
  it('looks for unfinished reports between 5 minutes and 24 hours old', async () => {
    const now = new Date('2026-12-23T12:00:00Z');

    await followUp.recoverReportFollowUps({ now });

    const { where, orderBy } = prisma.report.findMany.mock.calls[0][0];
    expect(where).toEqual({
      followUpDoneAt: null,
      createdAt: {
        gte: new Date('2026-12-22T12:00:00Z'),
        lte: new Date('2026-12-23T11:55:00Z'),
      },
    });
    expect(orderBy).toEqual({ createdAt: 'asc' });
  });

  it('runs each one again, marked as recovered, and counts the ones that finished', async () => {
    const seen = [];
    handler(EVENTS.REPORT_CREATED, (payload) => {
      seen.push(payload);
      return payload.reportId !== 'r-2';
    });
    prisma.report.findMany.mockResolvedValue([report, { ...report, id: 'r-2' }]);

    const result = await followUp.recoverReportFollowUps();

    expect(result).toEqual({ found: 2, recovered: 1 });
    expect(seen).toEqual([
      { ...event, recovered: true },
      { ...event, reportId: 'r-2', recovered: true },
    ]);
  });
});
