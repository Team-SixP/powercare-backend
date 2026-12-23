import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import bcrypt from 'bcryptjs';

const prisma = {
  user: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
  oneTimeCode: {
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  refreshToken: { create: jest.fn(), deleteMany: jest.fn() },
  $transaction: jest.fn((arg) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma))),
};
const sendMail = jest.fn();
jest.unstable_mockModule('../../../src/config/prisma.js', () => ({ prisma }));
jest.unstable_mockModule('../../../src/lib/mailer.js', () => ({ sendMail }));

const { default: request } = await import('supertest');
const { buildApp } = await import('../../../src/app.js');
const { hashCode } = await import('../../../src/lib/oneTimeCodes.js');
const { signSetupToken } = await import('../../../src/lib/tokens.js');

const app = buildApp();

const pending = {
  id: '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a',
  fullName: 'Chidi Eze',
  email: 'chidi@powercare.test',
  phone: null,
  role: 'TECHNICIAN',
  isActive: true,
  passwordHash: null,
  emailVerifiedAt: null,
  createdAt: new Date('2026-12-03T09:00:00Z'),
  estateRoles: [],
};
const storedCode = (overrides = {}) => ({
  id: 'otp-1',
  userId: pending.id,
  codeHash: hashCode('482913'),
  attempts: 0,
  consumedAt: null,
  expiresAt: new Date(Date.now() + 60_000),
  createdAt: new Date(Date.now() - 120_000),
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  sendMail.mockResolvedValue(undefined);
  prisma.oneTimeCode.create.mockResolvedValue({});
  prisma.oneTimeCode.update.mockResolvedValue({});
  prisma.oneTimeCode.updateMany.mockResolvedValue({ count: 1 });
  prisma.user.update.mockResolvedValue({});
  prisma.user.updateMany.mockResolvedValue({ count: 1 });
  prisma.refreshToken.create.mockResolvedValue({});
});

const post = (path, body) => request(app).post(`/api/v1/auth/${path}`).send(body);

describe('login before activation', () => {
  it('answers like a wrong password, so login does not reveal pending accounts', async () => {
    prisma.user.findUnique.mockResolvedValue(pending);
    const res = await post('login', { email: pending.email, password: 'anything-at-all' });

    prisma.user.findUnique.mockResolvedValue(null);
    const unknown = await post('login', {
      email: 'nobody@example.com',
      password: 'anything-at-all',
    });

    expect(res.status).toBe(401);
    expect(res.body).toEqual(unknown.body);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });
});

describe('POST /auth/verify-email', () => {
  it('accepts the right code, marks the email verified and returns a setup token', async () => {
    prisma.user.findUnique.mockResolvedValue(pending);
    prisma.oneTimeCode.findFirst.mockResolvedValue(storedCode());

    const res = await post('verify-email', { email: 'Chidi@PowerCare.test', code: '482913' });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ setupToken: expect.any(String), expiresIn: 900 });
    expect(prisma.oneTimeCode.updateMany).toHaveBeenCalledWith({
      where: { id: 'otp-1', consumedAt: null },
      data: { consumedAt: expect.any(Date) },
    });
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: pending.id },
      data: { emailVerifiedAt: expect.any(Date) },
    });
  });

  it('counts a wrong code as an attempt', async () => {
    prisma.user.findUnique.mockResolvedValue(pending);
    prisma.oneTimeCode.findFirst.mockResolvedValue(storedCode({ attempts: 1 }));

    const res = await post('verify-email', { email: pending.email, code: '000000' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CODE');
    // Counted in one statement, before the check, and only while attempts are left.
    expect(prisma.oneTimeCode.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'otp-1', consumedAt: null, attempts: { lt: 5 } },
      data: { attempts: { increment: 1 } },
    });
  });

  it('cancels the code once the 5th wrong try is counted', async () => {
    prisma.user.findUnique.mockResolvedValue(pending);
    prisma.oneTimeCode.findFirst.mockResolvedValue(storedCode({ attempts: 4 }));

    await post('verify-email', { email: pending.email, code: '000000' });

    // Decided by the database's count, not the row read before parallel guesses moved it on.
    expect(prisma.oneTimeCode.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: 'otp-1', consumedAt: null, attempts: { gte: 5 } },
      data: { consumedAt: expect.any(Date) },
    });
  });

  it('refuses even the right code once parallel guesses have used up the attempts', async () => {
    prisma.user.findUnique.mockResolvedValue(pending);
    // The row read says 0 attempts, but other requests counted theirs in the meantime.
    prisma.oneTimeCode.findFirst.mockResolvedValue(storedCode({ attempts: 0 }));
    prisma.oneTimeCode.updateMany.mockResolvedValueOnce({ count: 0 });

    const res = await post('verify-email', { email: pending.email, code: '482913' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CODE');
    expect(prisma.oneTimeCode.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('gives the same answer for an unknown email, an active account and no valid code', async () => {
    const answers = [];
    prisma.user.findUnique.mockResolvedValueOnce(null);
    answers.push(await post('verify-email', { email: 'x@powercare.test', code: '482913' }));
    prisma.user.findUnique.mockResolvedValueOnce({ ...pending, passwordHash: 'set' });
    answers.push(await post('verify-email', { email: pending.email, code: '482913' }));
    prisma.user.findUnique.mockResolvedValueOnce(pending);
    prisma.oneTimeCode.findFirst.mockResolvedValueOnce(null);
    answers.push(await post('verify-email', { email: pending.email, code: '482913' }));

    for (const res of answers) {
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_CODE');
    }
  });

  it('lets only one of two simultaneous requests use the code', async () => {
    prisma.user.findUnique.mockResolvedValue(pending);
    prisma.oneTimeCode.findFirst.mockResolvedValue(storedCode());
    // The attempt is counted, then the other request has already claimed the code.
    prisma.oneTimeCode.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    const res = await post('verify-email', { email: pending.email, code: '482913' });

    expect(res.status).toBe(400);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('requires a 6-digit code', async () => {
    const res = await post('verify-email', { email: pending.email, code: '12345' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('POST /auth/set-password', () => {
  it('sets the password once and logs the person in', async () => {
    prisma.user.findUnique.mockResolvedValue({ ...pending, passwordHash: 'set' });
    const { token } = signSetupToken(pending.id);

    const res = await post('set-password', { setupToken: token, password: 'my-own-secret-pass' });

    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toEqual(expect.any(String));
    expect(res.headers['set-cookie'].some((c) => c.startsWith('pc_refresh='))).toBe(true);
    const { where, data } = prisma.user.updateMany.mock.calls[0][0];
    expect(where).toMatchObject({ id: pending.id, passwordHash: null });
    expect(await bcrypt.compare('my-own-secret-pass', data.passwordHash)).toBe(true);
  });

  it('refuses a second use of the same token', async () => {
    prisma.user.updateMany.mockResolvedValue({ count: 0 });
    const { token } = signSetupToken(pending.id);

    const res = await post('set-password', { setupToken: token, password: 'my-own-secret-pass' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_SETUP_TOKEN');
  });

  it('refuses a normal access token in place of a setup token', async () => {
    const { signAccessToken } = await import('../../../src/lib/tokens.js');
    const { token } = signAccessToken({ id: pending.id, role: 'ADMIN' });

    const res = await post('set-password', { setupToken: token, password: 'my-own-secret-pass' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_SETUP_TOKEN');
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('requires at least 8 characters', async () => {
    const { token } = signSetupToken(pending.id);

    const res = await post('set-password', { setupToken: token, password: 'short' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('POST /auth/resend-code', () => {
  it('emails a new code and cancels the old ones', async () => {
    prisma.user.findUnique.mockResolvedValue(pending);
    prisma.oneTimeCode.findFirst.mockResolvedValue(storedCode());

    const res = await post('resend-code', { email: pending.email });

    expect(res.status).toBe(204);
    expect(prisma.oneTimeCode.updateMany).toHaveBeenCalledWith({
      where: { userId: pending.id, purpose: 'VERIFY_EMAIL', consumedAt: null },
      data: { consumedAt: expect.any(Date) },
    });
    const { codeHash } = prisma.oneTimeCode.create.mock.calls[0][0].data;
    const mail = sendMail.mock.calls[0][0];
    expect(mail.to).toBe(pending.email);
    const code = mail.text.match(/code is: (\d{6})/)[1];
    expect(hashCode(code)).toBe(codeHash);
  });

  it('waits a minute between codes', async () => {
    prisma.user.findUnique.mockResolvedValue(pending);
    prisma.oneTimeCode.findFirst.mockResolvedValue(storedCode({ createdAt: new Date() }));

    const res = await post('resend-code', { email: pending.email });

    expect(res.status).toBe(204);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('answers 204 without sending for unknown or already active emails', async () => {
    prisma.user.findUnique.mockResolvedValueOnce(null);
    const unknown = await post('resend-code', { email: 'nobody@powercare.test' });
    prisma.user.findUnique.mockResolvedValueOnce({ ...pending, passwordHash: 'set' });
    const active = await post('resend-code', { email: pending.email });

    expect(unknown.status).toBe(204);
    expect(active.status).toBe(204);
    expect(sendMail).not.toHaveBeenCalled();
  });
});
