import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

// Mock Prisma: these tests cover the auth rules without a database.
const prisma = {
  user: { findUnique: jest.fn() },
  refreshToken: {
    findUnique: jest.fn(),
    create: jest.fn(),
    updateMany: jest.fn(),
    deleteMany: jest.fn(),
  },
  $transaction: jest.fn((fn) => fn(prisma)),
};
jest.unstable_mockModule('../../../src/config/prisma.js', () => ({ prisma }));

const { default: request } = await import('supertest');
const { buildApp } = await import('../../../src/app.js');
const { hashToken, signAccessToken } = await import('../../../src/lib/tokens.js');
const { env } = await import('../../../src/config/env.js');

const app = buildApp();
const PASSWORD = 'correct-horse-battery';
const passwordHash = bcrypt.hashSync(PASSWORD, 4);

const manager = {
  id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
  fullName: 'Amaka Obi',
  email: 'manager@powercare.test',
  phone: null,
  passwordHash,
  role: 'MANAGER',
  isActive: true,
  createdAt: new Date('2026-12-01T09:00:00Z'),
  estateRoles: [{ estate: { id: '3f6c2a10-8b1e-4c2d-9a7e-1b2c3d4e5f60', name: 'Sunrise Estate' } }],
};

const refreshCookie = (res) => res.headers['set-cookie']?.find((c) => c.startsWith('pc_refresh='));
const cookieValue = (cookie) => cookie.split(';')[0].slice('pc_refresh='.length);

beforeEach(() => {
  jest.clearAllMocks();
  prisma.refreshToken.create.mockResolvedValue({});
  prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });
  prisma.refreshToken.deleteMany.mockResolvedValue({ count: 0 });
});

describe('POST /api/v1/auth/login', () => {
  it('returns an access token and the user, and sets an HttpOnly refresh cookie', async () => {
    prisma.user.findUnique.mockResolvedValue(manager);

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: '  Manager@PowerCare.test ', password: PASSWORD });

    expect(res.status).toBe(200);
    expect(prisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { email: 'manager@powercare.test' } }),
    );
    expect(res.body.data).toMatchObject({
      accessToken: expect.any(String),
      expiresIn: 900,
      user: { id: manager.id, role: 'MANAGER', estates: [{ name: 'Sunrise Estate' }] },
    });
    // Secrets never leave in the body.
    expect(res.body.data.refreshToken).toBeUndefined();
    expect(res.body.data.user.passwordHash).toBeUndefined();

    const cookie = refreshCookie(res);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Path=\/api\/v1/);
    // Only the hash of the refresh token is stored.
    const stored = prisma.refreshToken.create.mock.calls[0][0].data;
    expect(stored.tokenHash).toBe(hashToken(cookieValue(cookie)));
    expect(stored.tokenHash).not.toBe(cookieValue(cookie));
  });

  it('rejects a wrong password with INVALID_CREDENTIALS', async () => {
    prisma.user.findUnique.mockResolvedValue(manager);

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: manager.email, password: 'wrong-password' });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
  });

  it('gives the same answer for an unknown email', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@powercare.test', password: PASSWORD });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('logs in with a phone number in any common format', async () => {
    prisma.user.findUnique.mockResolvedValue({ ...manager, phone: '+2348031234567' });

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: '0803 123 4567', password: PASSWORD });

    expect(res.status).toBe(200);
    expect(prisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { phone: '+2348031234567' } }),
    );
  });

  it('logs in with an email sent as identifier', async () => {
    prisma.user.findUnique.mockResolvedValue(manager);

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'Manager@PowerCare.test', password: PASSWORD });

    expect(res.status).toBe(200);
    expect(prisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { email: 'manager@powercare.test' } }),
    );
  });

  it('gives the same answer for an unknown phone number', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: '08099999999', password: PASSWORD });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it.each([
    [{ identifier: '12345', password: PASSWORD }, 'identifier'],
    [{ identifier: 'not-an-email@', password: PASSWORD }, 'identifier'],
    [{ email: 'nonsense', password: PASSWORD }, 'email'],
    [{ password: PASSWORD }, 'identifier'],
  ])('rejects %j as a validation error on %s', async (body, path) => {
    const res = await request(app).post('/api/v1/auth/login').send(body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual([expect.objectContaining({ path })]);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('refuses a deactivated account', async () => {
    prisma.user.findUnique.mockResolvedValue({ ...manager, isActive: false });

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: manager.email, password: PASSWORD });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_DISABLED');
  });

  it('validates the body', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'not-an-email' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d) => d.path)).toEqual(['email', 'password']);
  });
});

describe('POST /api/v1/auth/refresh', () => {
  const storedToken = (overrides = {}) => ({
    id: 'rt-1',
    userId: manager.id,
    tokenHash: hashToken('old-token'),
    expiresAt: new Date(Date.now() + 60_000),
    revokedAt: null,
    user: manager,
    ...overrides,
  });

  it('rotates the refresh token and returns a new access token', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue(storedToken());

    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', 'pc_refresh=old-token');

    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toEqual(expect.any(String));
    expect(prisma.refreshToken.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tokenHash: hashToken('old-token') } }),
    );
    // Old token revoked, new one issued and sent as the cookie.
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { id: 'rt-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    const newValue = cookieValue(refreshCookie(res));
    expect(newValue).not.toBe('old-token');
    expect(prisma.refreshToken.create.mock.calls[0][0].data.tokenHash).toBe(hashToken(newValue));
  });

  it('returns 401 without a cookie', async () => {
    const res = await request(app).post('/api/v1/auth/refresh');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('returns 401 for an unknown token', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue(null);

    const res = await request(app).post('/api/v1/auth/refresh').set('Cookie', 'pc_refresh=nope');

    expect(res.status).toBe(401);
  });

  it('returns 401 for an expired token', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue(
      storedToken({ expiresAt: new Date(Date.now() - 1000) }),
    );

    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', 'pc_refresh=old-token');

    expect(res.status).toBe(401);
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
  });

  it('revokes every session when a used token comes back (theft)', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue(storedToken({ revokedAt: new Date() }));

    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', 'pc_refresh=old-token');

    expect(res.status).toBe(401);
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: manager.id, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
  });

  it('lets only one of two simultaneous refreshes win', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue(storedToken());
    prisma.refreshToken.updateMany.mockResolvedValueOnce({ count: 0 }); // the other request won

    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', 'pc_refresh=old-token');

    expect(res.status).toBe(401);
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
  });

  it('refuses a deactivated account', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue(
      storedToken({ user: { ...manager, isActive: false } }),
    );

    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', 'pc_refresh=old-token');

    expect(res.status).toBe(401);
  });
});

describe('POST /api/v1/auth/logout', () => {
  it('revokes the token and clears the cookie', async () => {
    const res = await request(app).post('/api/v1/auth/logout').set('Cookie', 'pc_refresh=tok');

    expect(res.status).toBe(204);
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { tokenHash: hashToken('tok'), revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(refreshCookie(res)).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it('succeeds without a cookie', async () => {
    const res = await request(app).post('/api/v1/auth/logout');

    expect(res.status).toBe(204);
    expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
  });
});

describe('GET /api/v1/auth/me', () => {
  it('returns the current user', async () => {
    prisma.user.findUnique.mockResolvedValue(manager);
    const { token } = signAccessToken(manager);

    const res = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: manager.id, email: manager.email });
    expect(res.body.data.passwordHash).toBeUndefined();
  });

  it('requires a token', async () => {
    const res = await request(app).get('/api/v1/auth/me');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('reports an expired token as TOKEN_EXPIRED', async () => {
    const expired = jwt.sign({ role: 'MANAGER' }, env.JWT_ACCESS_SECRET, {
      subject: manager.id,
      issuer: 'powercare-api',
      audience: 'powercare-web',
      expiresIn: -10,
    });

    const res = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${expired}`);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('rejects a token signed with another secret', async () => {
    const forged = jwt.sign({ role: 'ADMIN' }, 'some-other-secret-some-other-secret', {
      subject: manager.id,
      issuer: 'powercare-api',
      audience: 'powercare-web',
    });

    const res = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${forged}`);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects a deactivated user even with a valid token', async () => {
    prisma.user.findUnique.mockResolvedValue({ ...manager, isActive: false });
    const { token } = signAccessToken(manager);

    const res = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(401);
  });
});
