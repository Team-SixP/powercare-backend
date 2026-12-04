// The live-update stream (SSE), end to end over a real HTTP connection.
import http from 'node:http';
import { jest, it, expect, beforeAll, afterAll } from '@jest/globals';
import { cleanup, createEstate, createStaff, describeDb, prisma } from '../../helpers/db.js';

const requestTriage = jest.fn();
jest.unstable_mockModule('../../../src/lib/triageClient.js', () => ({
  requestTriage,
  TriageError: class extends Error {},
  TRIAGE_RETRIES: 2,
}));

const { buildApp } = await import('../../../src/app.js');
const { generateRefreshToken, hashToken } = await import('../../../src/lib/tokens.js');
const { registerEventHandlers, drainEventHandlers } =
  await import('../../../src/events/register.js');
const { closeAllStreams } = await import('../../../src/modules/notifications/realtime.js');

let server;
let base;
let estate;
let otherEstate;
let B;
let manager;
let otherManager;

async function sessionCookie(user) {
  const token = generateRefreshToken();
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  return `pc_refresh=${token}`;
}

/** Opens a stream and collects the events it receives. */
function openStream(cookie, query = '') {
  return new Promise((resolve) => {
    const events = [];
    const req = http.get(
      `${base}/api/v1/events${query}`,
      { headers: cookie ? { cookie } : {} },
      (res) => {
        let buffer = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          buffer += chunk;
          const parts = buffer.split('\n\n');
          buffer = parts.pop();
          for (const part of parts) {
            const event = /^event: (.+)$/m.exec(part)?.[1];
            const data = /^data: (.+)$/m.exec(part)?.[1];
            if (event) events.push({ event, data: JSON.parse(data) });
            else if (res.statusCode !== 200)
              events.push({ status: res.statusCode, body: JSON.parse(part) });
          }
        });
        res.on('end', () => {
          if (buffer && res.statusCode !== 200)
            events.push({ status: res.statusCode, body: JSON.parse(buffer) });
        });
        resolve({
          status: res.statusCode,
          type: res.headers['content-type'],
          events,
          close: () => req.destroy(),
        });
      },
    );
  });
}

const until = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
};

describeDb('GET /api/v1/events (live updates)', () => {
  beforeAll(async () => {
    ({
      estate,
      buildings: { B },
    } = await createEstate());
    ({ estate: otherEstate } = await createEstate());
    manager = await createStaff('MANAGER', estate.id);
    otherManager = await createStaff('MANAGER', otherEstate.id);
    requestTriage.mockResolvedValue({
      attempts: 1,
      result: {
        suggestedCategory: 'SOCKET',
        urgency: 'HIGH',
        dangerFlags: [],
        confidence: 0.9,
        modelVersion: 't',
      },
    });
    registerEventHandlers();
    server = http.createServer(buildApp());
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterAll(async () => {
    closeAllStreams();
    await new Promise((r) => server.close(r));
    await cleanup(otherEstate.id);
    await cleanup(estate.id, [manager.id, otherManager.id]);
  });

  it('needs the session cookie', async () => {
    const res = await fetch(`${base}/api/v1/events`);
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('UNAUTHORIZED');
  });

  it('refuses an estate the user is not linked to', async () => {
    const res = await fetch(`${base}/api/v1/events?estateId=${estate.id}`, {
      headers: { cookie: await sessionCookie(otherManager) },
    });
    expect(res.status).toBe(403);
  });

  it("streams the estate's reports, incidents and notifications to its staff only", async () => {
    const mine = await openStream(await sessionCookie(manager));
    const theirs = await openStream(await sessionCookie(otherManager));
    expect(mine.status).toBe(200);
    expect(mine.type).toMatch(/^text\/event-stream/);

    const form = new FormData();
    form.set('qrToken', B.units[0].qrToken);
    form.set('category', 'NO_POWER');
    form.set('description', 'No light, and smoke from the meter');
    const res = await fetch(`${base}/api/v1/public/reports`, { method: 'POST', body: form });
    expect(res.status).toBe(201);
    await drainEventHandlers(10_000);
    await until(() => mine.events.length >= 5);

    const names = mine.events.map((e) => e.event).sort();
    expect(names).toEqual(
      [
        'danger.flagged',
        'incident.updated',
        'notification',
        'notification',
        'report.created',
      ].sort(),
    );
    const incident = mine.events.find((e) => e.event === 'incident.updated').data;
    expect(incident).toMatchObject({ reference: expect.stringMatching(/^INC-/), reportCount: 1 });
    const report = mine.events.find((e) => e.event === 'report.created').data;
    expect(report).toMatchObject({
      isPotentiallyDangerous: true,
      location: { buildingName: 'Block B' },
    });
    expect(
      mine.events
        .filter((e) => e.event === 'notification')
        .map((e) => e.data.type)
        .sort(),
    ).toEqual(['DANGER_FLAG', 'INCIDENT_CREATED']);
    expect(theirs.events).toEqual([]);
    mine.close();
    theirs.close();
  });
});
