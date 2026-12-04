import { it, expect, beforeAll, afterAll } from '@jest/globals';
import { createStaff, describeDb, prisma } from '../../helpers/db.js';

const { default: request } = await import('supertest');
const { buildApp } = await import('../../../src/app.js');
const { signAccessToken } = await import('../../../src/lib/tokens.js');

const app = buildApp();
const auth = (user) => `Bearer ${signAccessToken(user).token}`;

let me;
let someoneElse;
let ids;

describeDb('notifications endpoints', () => {
  beforeAll(async () => {
    me = await createStaff('TECHNICIAN');
    someoneElse = await createStaff('MANAGER');
    const at = (m) => new Date(Date.now() - m * 60_000);
    const rows = await prisma.notification.createManyAndReturn({
      data: [
        {
          userId: me.id,
          type: 'NEW_REPORT',
          title: 'Old',
          body: 'b',
          createdAt: at(30),
          readAt: at(20),
        },
        {
          userId: me.id,
          type: 'DANGER_FLAG',
          title: 'Middle',
          body: 'b',
          createdAt: at(10),
          data: { reportId: 'x' },
        },
        { userId: me.id, type: 'ASSIGNMENT', title: 'New', body: 'b', createdAt: at(1) },
        { userId: someoneElse.id, type: 'NEW_REPORT', title: 'Not mine', body: 'b' },
      ],
    });
    ids = Object.fromEntries(rows.map((n) => [n.title, n.id]));
  });
  afterAll(() => prisma.user.deleteMany({ where: { id: { in: [me.id, someoneElse.id] } } }));

  const get = (q = '') =>
    request(app).get(`/api/v1/notifications${q}`).set('Authorization', auth(me));
  const post = (path, user = me) =>
    request(app).post(`/api/v1/notifications${path}`).set('Authorization', auth(user));

  it('requires login', async () => {
    expect((await request(app).get('/api/v1/notifications')).status).toBe(401);
  });

  it('lists my notifications newest first with the unread count', async () => {
    const res = await get();

    expect(res.status).toBe(200);
    expect(res.body.data.map((n) => n.title)).toEqual(['New', 'Middle', 'Old']);
    expect(res.body.data[1]).toMatchObject({
      type: 'DANGER_FLAG',
      data: { reportId: 'x' },
      readAt: null,
    });
    expect(res.body.data[0].data).toEqual({});
    expect(res.body.meta).toEqual({
      page: 1,
      pageSize: 20,
      total: 3,
      totalPages: 1,
      unreadCount: 2,
    });
  });

  it('filters unread and pages', async () => {
    expect((await get('?unread=true')).body.data.map((n) => n.title)).toEqual(['New', 'Middle']);
    const page2 = await get('?pageSize=2&page=2');
    expect(page2.body.data.map((n) => n.title)).toEqual(['Old']);
    expect((await get('?unread=yes')).status).toBe(400);
  });

  it('marks one as read, and only my own', async () => {
    expect((await post(`/${ids['Not mine']}/read`)).status).toBe(404);
    expect((await post('/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d/read')).status).toBe(404);

    expect((await post(`/${ids.Middle}/read`)).status).toBe(204);
    expect((await post(`/${ids.Middle}/read`)).status).toBe(204);
    expect((await get()).body.meta.unreadCount).toBe(1);
  });

  it('marks all of mine as read', async () => {
    expect((await post('/read-all')).status).toBe(204);
    expect((await get()).body.meta.unreadCount).toBe(0);
    const theirs = await prisma.notification.findUnique({ where: { id: ids['Not mine'] } });
    expect(theirs.readAt).toBeNull();
  });
});
