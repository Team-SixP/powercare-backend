import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const prisma = {
  user: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  estate: { count: jest.fn() },
  oneTimeCode: { create: jest.fn(), updateMany: jest.fn() },
  refreshToken: { updateMany: jest.fn() },
  $transaction: jest.fn((arg) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma))),
};
const sendMail = jest.fn();
jest.unstable_mockModule('../../../src/config/prisma.js', () => ({ prisma }));
jest.unstable_mockModule('../../../src/lib/mailer.js', () => ({ sendMail }));

const { default: request } = await import('supertest');
const { buildApp } = await import('../../../src/app.js');
const { signAccessToken } = await import('../../../src/lib/tokens.js');

const app = buildApp();
const ADMIN = { id: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', role: 'ADMIN' };
const ESTATE = '3f6c2a10-8b1e-4c2d-9a7e-1b2c3d4e5f60';
const asRole = (role, id = ADMIN.id) => `Bearer ${signAccessToken({ id, role }).token}`;

const row = (overrides = {}) => ({
  id: '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a',
  fullName: 'Chidi Eze',
  email: 'chidi@powercare.test',
  phone: null,
  role: 'TECHNICIAN',
  isActive: true,
  passwordHash: null,
  createdAt: new Date('2026-12-03T09:00:00Z'),
  estateRoles: [{ estate: { id: ESTATE, name: 'Sunrise Estate' } }],
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  sendMail.mockResolvedValue(undefined);
  prisma.oneTimeCode.create.mockResolvedValue({});
  prisma.oneTimeCode.updateMany.mockResolvedValue({ count: 0 });
  prisma.refreshToken.updateMany.mockResolvedValue({ count: 2 });
});

describe('access', () => {
  it.each(['MANAGER', 'TECHNICIAN'])('refuses %s', async (role) => {
    const res = await request(app).get('/api/v1/users').set('Authorization', asRole(role));

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('requires login', async () => {
    expect((await request(app).get('/api/v1/users')).status).toBe(401);
  });
});

describe('POST /api/v1/users', () => {
  const body = {
    fullName: 'Chidi Eze',
    email: 'Chidi@PowerCare.test',
    role: 'TECHNICIAN',
    estateIds: [ESTATE],
  };

  it('creates the account without a password and emails an activation code', async () => {
    prisma.estate.count.mockResolvedValue(1);
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue(row());

    const res = await request(app)
      .post('/api/v1/users')
      .set('Authorization', asRole('ADMIN'))
      .send(body);

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ email: 'chidi@powercare.test', isActivated: false });
    expect(res.body.meta).toEqual({ activationEmailSent: true });
    expect(prisma.user.create.mock.calls[0][0].data).toMatchObject({
      email: 'chidi@powercare.test',
      passwordHash: null,
      estateRoles: { create: [{ estateId: ESTATE }] },
    });
    expect(sendMail.mock.calls[0][0].text).toMatch(/code is: \d{6}/);
  });

  it('stores the phone number as +234…', async () => {
    prisma.estate.count.mockResolvedValue(1);
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue(row({ phone: '+2348059876543' }));

    const res = await request(app)
      .post('/api/v1/users')
      .set('Authorization', asRole('ADMIN'))
      .send({ ...body, phone: '0805 987 6543' });

    expect(res.status).toBe(201);
    expect(prisma.user.create.mock.calls[0][0].data.phone).toBe('+2348059876543');
  });

  it('rejects a phone number that is not a Nigerian mobile', async () => {
    const res = await request(app)
      .post('/api/v1/users')
      .set('Authorization', asRole('ADMIN'))
      .send({ ...body, phone: '12345' });

    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([expect.objectContaining({ path: 'phone' })]);
  });

  it('rejects a phone number another account already uses', async () => {
    prisma.estate.count.mockResolvedValue(1);
    prisma.user.findUnique
      .mockResolvedValueOnce(null) // email is free
      .mockResolvedValueOnce({ id: 'someone-else' }); // phone is not

    const res = await request(app)
      .post('/api/v1/users')
      .set('Authorization', asRole('ADMIN'))
      .send({ ...body, phone: '08059876543' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PHONE_TAKEN');
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('answers PHONE_TAKEN when two admins save the same number at once', async () => {
    prisma.estate.count.mockResolvedValue(1);
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), {
        code: 'P2002',
        meta: { target: ['phone'] },
      }),
    );

    const res = await request(app)
      .post('/api/v1/users')
      .set('Authorization', asRole('ADMIN'))
      .send({ ...body, phone: '08059876543' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PHONE_TAKEN');
  });

  it('still creates the account when the email fails, and says so', async () => {
    prisma.estate.count.mockResolvedValue(1);
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue(row());
    sendMail.mockRejectedValue(new Error('SMTP down'));

    const res = await request(app)
      .post('/api/v1/users')
      .set('Authorization', asRole('ADMIN'))
      .send(body);

    expect(res.status).toBe(201);
    expect(res.body.meta).toEqual({ activationEmailSent: false });
  });

  it('rejects a taken email', async () => {
    prisma.estate.count.mockResolvedValue(1);
    prisma.user.findUnique.mockResolvedValue(row());

    const res = await request(app)
      .post('/api/v1/users')
      .set('Authorization', asRole('ADMIN'))
      .send(body);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('rejects unknown estates', async () => {
    prisma.estate.count.mockResolvedValue(0);

    const res = await request(app)
      .post('/api/v1/users')
      .set('Authorization', asRole('ADMIN'))
      .send(body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('UNKNOWN_ESTATE');
  });

  it('does not accept a password from the admin', async () => {
    prisma.estate.count.mockResolvedValue(1);
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue(row());

    await request(app)
      .post('/api/v1/users')
      .set('Authorization', asRole('ADMIN'))
      .send({ ...body, password: 'admin-chosen-pass' });

    expect(prisma.user.create.mock.calls[0][0].data.passwordHash).toBeNull();
  });
});

describe('GET /api/v1/users', () => {
  it('lists staff with paging and never returns password hashes', async () => {
    prisma.user.findMany.mockResolvedValue([row({ passwordHash: 'secret-hash' })]);
    prisma.user.count.mockResolvedValue(21);

    const res = await request(app)
      .get('/api/v1/users?role=TECHNICIAN&page=2&pageSize=20')
      .set('Authorization', asRole('ADMIN'));

    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ page: 2, pageSize: 20, total: 21, totalPages: 2 });
    expect(res.body.data[0]).toMatchObject({ isActivated: true });
    expect(JSON.stringify(res.body)).not.toContain('secret-hash');
    expect(prisma.user.findMany.mock.calls[0][0]).toMatchObject({ skip: 20, take: 20 });
  });
});

describe('PATCH /api/v1/users/:userId', () => {
  it('deactivating ends all sessions', async () => {
    prisma.user.findUnique.mockResolvedValue(row());
    prisma.user.update.mockResolvedValue(row({ isActive: false }));

    const res = await request(app)
      .patch(`/api/v1/users/${row().id}`)
      .set('Authorization', asRole('ADMIN'))
      .send({ isActive: false });

    expect(res.status).toBe(200);
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: row().id, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('stops admins deactivating themselves', async () => {
    const res = await request(app)
      .patch(`/api/v1/users/${ADMIN.id}`)
      .set('Authorization', asRole('ADMIN'))
      .send({ isActive: false });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CANNOT_DEACTIVATE_SELF');
  });

  it('corrects the email of an account waiting for activation and sends a new code', async () => {
    prisma.user.findUnique
      .mockResolvedValueOnce(row()) // the account
      .mockResolvedValueOnce(null); // new email is free
    prisma.user.update.mockResolvedValue(row({ email: 'chidi.eze@powercare.test' }));

    const res = await request(app)
      .patch(`/api/v1/users/${row().id}`)
      .set('Authorization', asRole('ADMIN'))
      .send({ email: 'Chidi.Eze@PowerCare.test' });

    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ activationEmailSent: true });
    expect(prisma.user.update.mock.calls[0][0].data).toEqual({
      email: 'chidi.eze@powercare.test',
      emailVerifiedAt: null,
    });
    expect(sendMail.mock.calls[0][0].to).toBe('chidi.eze@powercare.test');
  });

  it('locks the email once the account is activated', async () => {
    prisma.user.findUnique.mockResolvedValue(row({ passwordHash: 'set' }));

    const res = await request(app)
      .patch(`/api/v1/users/${row().id}`)
      .set('Authorization', asRole('ADMIN'))
      .send({ email: 'someone.else@powercare.test' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_LOCKED');
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('rejects a corrected email that is already taken', async () => {
    prisma.user.findUnique.mockResolvedValueOnce(row()).mockResolvedValueOnce(row({ id: 'other' }));

    const res = await request(app)
      .patch(`/api/v1/users/${row().id}`)
      .set('Authorization', asRole('ADMIN'))
      .send({ email: 'taken@powercare.test' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('rejects a new phone number another account already uses', async () => {
    prisma.user.findUnique
      .mockResolvedValueOnce(row()) // the account
      .mockResolvedValueOnce({ id: 'someone-else' }); // owner of the number

    const res = await request(app)
      .patch(`/api/v1/users/${row().id}`)
      .set('Authorization', asRole('ADMIN'))
      .send({ phone: '08059876543' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PHONE_TAKEN');
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('lets an account keep its own phone number', async () => {
    prisma.user.findUnique.mockResolvedValue(row({ phone: '+2348059876543' }));
    prisma.user.update.mockResolvedValue(row({ phone: '+2348059876543', fullName: 'Chidi E.' }));

    const res = await request(app)
      .patch(`/api/v1/users/${row().id}`)
      .set('Authorization', asRole('ADMIN'))
      .send({ phone: '0805 987 6543', fullName: 'Chidi E.' });

    expect(res.status).toBe(200);
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
  });

  it('sends no code when the email is unchanged', async () => {
    prisma.user.findUnique.mockResolvedValue(row());
    prisma.user.update.mockResolvedValue(row({ fullName: 'Chidi E.' }));

    const res = await request(app)
      .patch(`/api/v1/users/${row().id}`)
      .set('Authorization', asRole('ADMIN'))
      .send({ email: row().email, fullName: 'Chidi E.' });

    expect(res.status).toBe(200);
    expect(res.body.meta).toBeUndefined();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('rejects fields that cannot be changed here', async () => {
    const res = await request(app)
      .patch(`/api/v1/users/${row().id}`)
      .set('Authorization', asRole('ADMIN'))
      .send({ role: 'ADMIN' });

    expect(res.status).toBe(400);
  });
});
