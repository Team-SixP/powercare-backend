import { it, expect, beforeEach, afterEach } from '@jest/globals';
import {
  cleanup,
  createEstate,
  createReport,
  createStaff,
  describeDb,
  prisma,
} from '../../helpers/db.js';

const notifications = await import('../../../src/modules/notifications/notifications.service.js');
const { isGroupable } = await import('../../../src/modules/incidents/grouping.js');
const { groupReport } = await import('../../../src/modules/incidents/incidents.service.js');

let estate;
let other;
let A;
let manager;
let otherManager;
const users = [];

const inbox = (userId) =>
  prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });

describeDb('notifications (reacting to the report handlers)', () => {
  beforeEach(async () => {
    ({
      estate,
      buildings: { A },
    } = await createEstate());
    ({ estate: other } = await createEstate());
    manager = await createStaff('MANAGER', estate.id);
    otherManager = await createStaff('MANAGER', other.id);
    users.push(manager.id, otherManager.id);
  });
  afterEach(async () => {
    await cleanup(other.id);
    await cleanup(estate.id, users.splice(0));
  });

  it('alerts the estate managers about a dangerous report straight away', async () => {
    const r = await createReport({
      building: A,
      unit: A.units[0],
      category: 'SOCKET',
      isPotentiallyDangerous: true,
      keywordFlags: ['sparks', 'burning smell'],
    });

    await notifications.notifyReportCreated({ reportId: r.id }, isGroupable);

    const [n] = await inbox(manager.id);
    expect(n).toMatchObject({
      type: 'DANGER_FLAG',
      title: `Danger flagged: Block A, Flat ${A.units[0].label}`,
      data: { reportId: r.id },
    });
    expect(n.body).toMatch(/^PCN-\d{6} · sparks, burning smell/);
    expect(await inbox(otherManager.id)).toHaveLength(0);
  });

  it('announces single non-outage reports, but not each outage report', async () => {
    const socket = await createReport({ building: A, unit: A.units[0], category: 'SOCKET' });
    const outage = await createReport({ building: A, unit: A.units[1], category: 'NO_POWER' });

    await notifications.notifyReportCreated({ reportId: socket.id }, isGroupable);
    await notifications.notifyReportCreated({ reportId: outage.id }, isGroupable);

    const inboxItems = await inbox(manager.id);
    expect(inboxItems.map((n) => [n.type, n.title])).toEqual([
      ['NEW_REPORT', 'New report: Socket'],
    ]);
  });

  it('announces new incidents and incidents that grow, not every report that joins', async () => {
    const results = [];
    for (const unit of A.units.slice(0, 3)) {
      const r = await createReport({ building: A, unit });
      results.push(await groupReport(r.id));
    }
    for (const result of results) await notifications.notifyIncidentChange(result);

    const items = await inbox(manager.id);
    expect(items.map((n) => n.type)).toEqual(['INCIDENT_CREATED', 'INCIDENT_UPDATED']);
    expect(items[1].title).toBe('Incident grew: Power outage — Block A');
    expect(items[1].body).toMatch(/now looks like a building fault · 3 reports, 3 flats$/);
  });

  it('announces a new repeat-fault alert', async () => {
    const alert = await prisma.recurrenceAlert.create({
      data: {
        unitId: A.units[0].id,
        category: 'SOCKET',
        occurrenceCount: 3,
        windowDays: 60,
        threshold: 3,
        firstOccurrenceAt: new Date(),
        lastOccurrenceAt: new Date(),
      },
    });

    await notifications.notifyRecurrence({ alertId: alert.id, created: false });
    await notifications.notifyRecurrence({ alertId: alert.id, created: true });

    const items = await inbox(manager.id);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      type: 'RECURRENCE_ALERT',
      title: `Repeat fault: Block A, Flat ${A.units[0].label}`,
      body: 'Socket reported 3 times in 60 days',
    });
  });

  it('flags danger the AI found but the keyword check missed', async () => {
    const r = await createReport({ building: A, unit: A.units[0], category: 'METER' });
    const ai = {
      reportId: r.id,
      status: 'COMPLETED',
      keywordFlagged: false,
      dangerFlags: ['melting'],
      suggestedSeverity: 'HIGH',
      confidence: 0.82,
    };

    await notifications.notifyAiDanger({ ...ai, keywordFlagged: true });
    await notifications.notifyAiDanger({ ...ai, dangerFlags: [], suggestedSeverity: 'MEDIUM' });
    await notifications.notifyAiDanger({ ...ai, status: 'FAILED' });
    await notifications.notifyAiDanger(ai);

    const items = await inbox(manager.id);
    expect(items).toHaveLength(1);
    expect(items[0].title).toMatch(/^AI flagged possible danger: Block A/);
    expect(items[0].body).toMatch(/AI suggests HIGH \(82%\): melting\. Please check\.$/);
  });

  it('falls back to the admins when an estate has no active manager', async () => {
    await prisma.user.update({ where: { id: manager.id }, data: { isActive: false } });
    const admin = await createStaff('ADMIN');
    users.push(admin.id);

    const recipients = await notifications.findEstateRecipients(estate.id);

    expect(recipients).toContain(admin.id);
    expect(recipients).not.toContain(manager.id);
    expect(recipients).not.toContain(otherManager.id);
  });
});
