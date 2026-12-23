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
  refreshToken: { create: jest.fn(), updateMany: jest.fn(), deleteMany: jest.fn() },
  $transaction: jest.fn((arg) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma))),
};
const sendMail = jest.fn();
jest.unstable_mockModule('../../../src/config/prisma.js', () => ({ prisma }));
jest.unstable_mockModule('../../../src/lib/mailer.js', () => ({ sendMail }));

const { default: request } = await import('supertest');
const { buildApp } = await import('../../../src/app.js');
const { hashCode } = await import('../../../src/lib/oneTimeCodes.js');
const { signResetToken, signSetupToken } = await import('../../../src/lib/tokens.js');

const app = buildApp();
const OLD_HASH = bcrypt.hashSync('old-password-123', 4);

const active = {
  id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
  fullName: 'Amaka Obi',
  email: 'manager@powercare.test',
  phone: null,
  role: 'MANAGER',
  isActive: true,
  passwordHash: OLD_HASH,
  emailVerifiedAt: new Date(),
  createdAt: new Date('2026-12-01T09:00:00Z'),
  estateRoles: [],
};
const pending = { ...active, id: '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a', passwordHash: null };
const storedCode = (overrides = {}) => ({
  id: 'otp-9',
  userId: active.id,
  codeHash: hashCode('739104'),
  attempts: 0,
  consumedAt: null,
  expiresAt: new Date(Date.now() + 60_000),
  createdAt: new Date(Date.now() - 120_000),
  ...overrides,
});
const post = (path, body) => request(app).post(`/api/v1/auth/${path}`).send(body);

beforeEach(() => {
  jest.clearAllMocks();
  sendMail.mockResolvedValue(undefined);
  prisma.oneTimeCode.create.mockResolvedValue({});
  prisma.oneTimeCode.update.mockResolvedValue({});
  prisma.oneTimeCode.updateMany.mockResolvedValue({ count: 1 });
  prisma.oneTimeCode.findFirst.mockResolvedValue(null);
  prisma.user.updateMany.mockResolvedValue({ count: 1 });
  prisma.refreshToken.create.mockResolvedValue({});
  prisma.refreshToken.updateMany.mockResolvedValue({ count: 3 });
});

describe('POST /auth/forgot-password', () => {
  it('emails a reset code to an activated account', async () => {
    prisma.user.findUnique.mockResolvedValue(active);

    const res = await post('forgot-password', { email: 'Manager@PowerCare.test' });

    expect(res.status).toBe(204);
    expect(prisma.oneTimeCode.create.mock.calls[0][0].data).toMatchObject({
      userId: active.id,
      purpose: 'RESET_PASSWORD',
    });
    expect(sendMail.mock.calls[0][0].subject).toMatch(/password reset code: \d{6}/);
  });

  it('takes a phone number but still sends the code by email', async () => {
    prisma.user.findUnique.mockResolvedValue({ ...active, phone: '+2348031234567' });

    const res = await post('forgot-password', { identifier: '08031234567' });

    expect(res.status).toBe(204);
    expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { phone: '+2348031234567' } });
    expect(sendMail.mock.calls[0][0].to).toBe(active.email);
    expect(sendMail.mock.calls[0][0].text).toMatch(/email or phone number and this code/);
  });

  it('sends an activation code instead to an account waiting for activation', async () => {
    prisma.user.findUnique.mockResolvedValue(pending);

    await post('forgot-password', { email: pending.email });

    expect(prisma.oneTimeCode.create.mock.calls[0][0].data.purpose).toBe('VERIFY_EMAIL');
    expect(sendMail.mock.calls[0][0].subject).toMatch(/activation code/);
  });

  it('answers 204 and sends nothing for unknown or deactivated accounts', async () => {
    prisma.user.findUnique.mockResolvedValueOnce(null);
    const unknown = await post('forgot-password', { email: 'nobody@powercare.test' });
    prisma.user.findUnique.mockResolvedValueOnce({ ...active, isActive: false });
    const disabled = await post('forgot-password', { email: active.email });

    expect(unknown.status).toBe(204);
    expect(disabled.status).toBe(204);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('waits a minute between codes', async () => {
    prisma.user.findUnique.mockResolvedValue(active);
    prisma.oneTimeCode.findFirst.mockResolvedValue(storedCode({ createdAt: new Date() }));

    await post('forgot-password', { email: active.email });

    expect(sendMail).not.toHaveBeenCalled();
  });
});

describe('POST /auth/verify-reset-code', () => {
  it('accepts the right code and returns a reset token', async () => {
    prisma.user.findUnique.mockResolvedValue(active);
    prisma.oneTimeCode.findFirst.mockResolvedValue(storedCode());

    const res = await post('verify-reset-code', { email: active.email, code: '739104' });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ resetToken: expect.any(String), expiresIn: 900 });
    expect(prisma.oneTimeCode.findFirst.mock.calls[0][0].where).toMatchObject({
      purpose: 'RESET_PASSWORD',
    });
  });

  it('accepts the phone number the person typed on the previous screen', async () => {
    prisma.user.findUnique.mockResolvedValue({ ...active, phone: '+2348031234567' });
    prisma.oneTimeCode.findFirst.mockResolvedValue(storedCode());

    const res = await post('verify-reset-code', {
      identifier: '+234 803 123 4567',
      code: '739104',
    });

    expect(res.status).toBe(200);
    expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { phone: '+2348031234567' } });
  });

  it('rejects a wrong code and counts the attempt', async () => {
    prisma.user.findUnique.mockResolvedValue(active);
    prisma.oneTimeCode.findFirst.mockResolvedValue(storedCode());

    const res = await post('verify-reset-code', { email: active.email, code: '000000' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CODE');
    expect(prisma.oneTimeCode.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'otp-9', consumedAt: null, attempts: { lt: 5 } },
      data: { attempts: { increment: 1 } },
    });
  });

  it('does not accept reset codes for accounts waiting for activation', async () => {
    prisma.user.findUnique.mockResolvedValue(pending);

    const res = await post('verify-reset-code', { email: pending.email, code: '739104' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CODE');
  });
});

describe('POST /auth/reset-password', () => {
  it('sets the new password, logs out other devices and starts a session', async () => {
    prisma.user.findUnique.mockResolvedValue(active);
    const { token } = signResetToken(active);

    const res = await post('reset-password', { resetToken: token, password: 'brand-new-pass-1' });

    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toEqual(expect.any(String));
    const { where, data } = prisma.user.updateMany.mock.calls[0][0];
    expect(where).toMatchObject({ id: active.id, passwordHash: OLD_HASH });
    expect(await bcrypt.compare('brand-new-pass-1', data.passwordHash)).toBe(true);
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: active.id, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('refuses the token once the password has changed (no replay)', async () => {
    const { token } = signResetToken(active);
    prisma.user.findUnique.mockResolvedValue({ ...active, passwordHash: 'a-different-hash' });

    const res = await post('reset-password', { resetToken: token, password: 'another-pass-2' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_RESET_TOKEN');
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('refuses an activation setup token in place of a reset token', async () => {
    const { token } = signSetupToken(active.id);

    const res = await post('reset-password', { resetToken: token, password: 'another-pass-2' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_RESET_TOKEN');
  });

  it('refuses a deactivated account', async () => {
    prisma.user.findUnique.mockResolvedValue({ ...active, isActive: false });
    const { token } = signResetToken(active);

    const res = await post('reset-password', { resetToken: token, password: 'another-pass-2' });

    expect(res.status).toBe(400);
  });
});
