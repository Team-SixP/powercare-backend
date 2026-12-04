import { it, expect, beforeEach, afterEach } from '@jest/globals';
import {
  cleanup,
  createEstate,
  createReport,
  daysAgo,
  describeDb,
  prisma,
} from '../../helpers/db.js';

const { checkRecurrence } = await import('../../../src/modules/recurrence/recurrence.service.js');

let estate;
let unit;
let building;

const report = (days, category = 'SOCKET') =>
  createReport({
    building,
    unit,
    category,
    description: 'Socket not working',
    createdAt: daysAgo(days),
  });
const alertsOf = () => prisma.recurrenceAlert.findMany({ where: { unitId: unit.id } });

describeDb('checkRecurrence (report.created → repeat-fault alerts)', () => {
  beforeEach(async () => {
    const made = await createEstate({ recurrenceThreshold: 3, recurrenceWindowDays: 60 });
    estate = made.estate;
    building = made.buildings.A;
    unit = building.units[0];
  });
  afterEach(() => cleanup(estate.id));

  it('does nothing below the threshold', async () => {
    await report(20);
    const r = await report(0);

    expect(await checkRecurrence(r.id)).toBeNull();
    expect(await alertsOf()).toHaveLength(0);
  });

  it('opens an alert when the threshold is reached', async () => {
    const first = await report(40);
    await report(20);
    const r = await report(0);

    const result = await checkRecurrence(r.id);

    expect(result).toMatchObject({ created: true, occurrenceCount: 3, unitId: unit.id });
    const [alert] = await alertsOf();
    expect(alert).toMatchObject({
      status: 'OPEN',
      category: 'SOCKET',
      occurrenceCount: 3,
      threshold: 3,
      windowDays: 60,
    });
    expect(alert.firstOccurrenceAt).toEqual(first.createdAt);
    expect(alert.lastOccurrenceAt).toEqual(r.createdAt);
  });

  it('updates the same alert on the next repeat instead of opening another', async () => {
    await report(40);
    await report(20);
    await checkRecurrence((await report(10)).id);

    const result = await checkRecurrence((await report(0)).id);

    expect(result).toMatchObject({ created: false, occurrenceCount: 4 });
    const alerts = await alertsOf();
    expect(alerts).toHaveLength(1);
    expect(alerts[0].occurrenceCount).toBe(4);
  });

  it('ignores reports outside the window, other categories and other flats', async () => {
    await report(90);
    await report(10, 'LIGHTING');
    await createReport({ building, unit: building.units[1], category: 'SOCKET' });
    await report(10);

    expect(await checkRecurrence((await report(0)).id)).toBeNull();
  });

  it('keeps updating an acknowledged alert', async () => {
    await report(30);
    await report(20);
    const { alertId } = await checkRecurrence((await report(10)).id);
    await prisma.recurrenceAlert.update({
      where: { id: alertId },
      data: { status: 'ACKNOWLEDGED' },
    });

    const result = await checkRecurrence((await report(0)).id);

    expect(result).toMatchObject({ alertId, created: false, occurrenceCount: 4 });
    expect(await alertsOf()).toHaveLength(1);
  });

  it('opens a new alert when the fault comes back after the alert was closed', async () => {
    await report(30);
    await report(20);
    const { alertId } = await checkRecurrence((await report(10)).id);
    await prisma.recurrenceAlert.update({ where: { id: alertId }, data: { status: 'CLOSED' } });

    const result = await checkRecurrence((await report(0)).id);

    expect(result).toMatchObject({ created: true });
    expect(result.alertId).not.toBe(alertId);
  });

  it('reads the threshold from the estate settings', async () => {
    await prisma.estateSettings.update({
      where: { estateId: estate.id },
      data: { recurrenceThreshold: 2 },
    });
    await report(5);

    expect(await checkRecurrence((await report(0)).id)).toMatchObject({ occurrenceCount: 2 });
  });

  it('skips common-area reports', async () => {
    const r = await createReport({ building, unit: null, category: 'LIGHTING' });
    expect(await checkRecurrence(r.id)).toBeNull();
  });

  it('opens only one alert when repeats arrive together', async () => {
    await report(30);
    const [a, b] = await Promise.all([report(1), report(0)]);

    const results = await Promise.all([checkRecurrence(a.id), checkRecurrence(b.id)]);

    expect(results.filter((r) => r?.created)).toHaveLength(1);
    expect(await alertsOf()).toHaveLength(1);
  });
});
