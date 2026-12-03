// Email codes for staff accounts:
// - activation: an admin creates the account, the person gets a 6-digit code, confirms it and
//   sets their own password (the admin never knows it);
// - password reset: "Forgot password?" sends a code, the person confirms it and sets a new one.
import bcrypt from 'bcryptjs';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../lib/AppError.js';
import { sendMail } from '../../lib/mailer.js';
import {
  CODE_TTL_MINUTES,
  MAX_ATTEMPTS,
  RESEND_COOLDOWN_SECONDS,
  codeMatches,
  generateCode,
  hashCode,
} from '../../lib/oneTimeCodes.js';
import {
  signResetToken,
  signSetupToken,
  verifyResetToken,
  verifySetupToken,
} from '../../lib/tokens.js';
import { BCRYPT_ROUNDS, revokeAllSessions, startSession } from './auth.service.js';

const ACTIVATE = 'VERIFY_EMAIL';
const RESET = 'RESET_PASSWORD';

const invalidCode = () =>
  new AppError(400, 'INVALID_CODE', 'The code is wrong or has expired. Ask for a new one.');

/** Waiting for activation: no password yet. */
const isPending = (user) => Boolean(user?.isActive && user.passwordHash === null);
/** Activated and allowed in: can reset a forgotten password. */
const isActivated = (user) => Boolean(user?.isActive && user.passwordHash !== null);

const footer = (minutes) =>
  `The code expires in ${minutes} minutes; you can ask for a new one from the same screen.\n\n` +
  `If you were not expecting this email, you can ignore it.\n`;

const EMAILS = {
  [ACTIVATE]: (user, code) => ({
    to: user.email,
    subject: `Your PowerCare activation code: ${code}`,
    text:
      `Hello ${user.fullName},\n\n` +
      `An account has been created for you on PowerCare NG.\n\n` +
      `Your activation code is: ${code}\n\n` +
      `Open the PowerCare app, choose "Activate account", enter your email and this code, then choose your password. ` +
      footer(CODE_TTL_MINUTES),
  }),
  [RESET]: (user, code) => ({
    to: user.email,
    subject: `Your PowerCare password reset code: ${code}`,
    text:
      `Hello ${user.fullName},\n\n` +
      `Someone asked to reset the password of your PowerCare NG account.\n\n` +
      `Your reset code is: ${code}\n\n` +
      `Enter it in the app and choose a new password. If this wasn't you, ignore this email: your password stays the same. ` +
      footer(CODE_TTL_MINUTES),
  }),
};

/**
 * Creates a new code for a purpose (cancelling older ones of that purpose) and emails it.
 * @param {{ id: string, email: string, fullName: string }} user
 * @param {'VERIFY_EMAIL'|'RESET_PASSWORD'} purpose
 * @returns {Promise<boolean>} whether the email was sent
 */
async function issueCode(user, purpose) {
  const code = generateCode();
  const now = new Date();
  await prisma.$transaction([
    prisma.oneTimeCode.updateMany({
      where: { userId: user.id, purpose, consumedAt: null },
      data: { consumedAt: now },
    }),
    prisma.oneTimeCode.create({
      data: {
        userId: user.id,
        purpose,
        codeHash: hashCode(code),
        expiresAt: new Date(now.getTime() + CODE_TTL_MINUTES * 60_000),
      },
    }),
  ]);
  try {
    await sendMail(EMAILS[purpose](user, code));
    return true;
  } catch (err) {
    logger.error(
      { err: { message: err.message, code: err.code }, userId: user.id, purpose },
      'Code email failed',
    );
    return false;
  }
}

/** Issues a code unless one was sent less than a minute ago. */
async function issueCodeWithCooldown(user, purpose) {
  const latest = await prisma.oneTimeCode.findFirst({
    where: { userId: user.id, purpose },
    orderBy: { createdAt: 'desc' },
  });
  const cooling =
    latest && Date.now() - latest.createdAt.getTime() < RESEND_COOLDOWN_SECONDS * 1000;
  if (!cooling) await issueCode(user, purpose);
}

/**
 * Checks a code for a purpose and uses it up. Every failure gives the same INVALID_CODE.
 * @throws {AppError} 400 INVALID_CODE
 */
async function consumeCode(user, purpose, code) {
  const now = new Date();
  const stored = await prisma.oneTimeCode.findFirst({
    where: { userId: user.id, purpose, consumedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: 'desc' },
  });
  if (!stored) throw invalidCode();

  if (!codeMatches(code, stored.codeHash)) {
    const attempts = stored.attempts + 1;
    await prisma.oneTimeCode.update({
      where: { id: stored.id },
      data: { attempts, ...(attempts >= MAX_ATTEMPTS && { consumedAt: now }) },
    });
    throw invalidCode();
  }

  // Claim the code once, even if two requests arrive together.
  const { count } = await prisma.oneTimeCode.updateMany({
    where: { id: stored.id, consumedAt: null },
    data: { consumedAt: now },
  });
  if (count === 0) throw invalidCode();
  return now;
}

// ── Activation ──────────────────────────────────────────────

/**
 * Emails a new activation code. Used when an admin creates an account or corrects its email.
 * @param {{ id: string, email: string, fullName: string }} user
 * @returns {Promise<boolean>} whether the email was sent
 */
export const sendActivationCode = (user) => issueCode(user, ACTIVATE);

/**
 * Sends a new activation code if the email belongs to an account waiting for activation.
 * Always looks the same to the caller, so it can't be used to discover accounts.
 * @param {string} email lower-cased
 */
export async function resendActivationCode(email) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (isPending(user)) await issueCodeWithCooldown(user, ACTIVATE);
}

/**
 * Checks the activation code. On success the email counts as verified and a short-lived
 * setup token is returned for choosing the password.
 * @param {{ email: string, code: string }} input
 * @returns {Promise<{ setupToken: string, expiresIn: number }>}
 * @throws {AppError} 400 INVALID_CODE (same answer for every failure)
 */
export async function verifyEmail({ email, code }) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!isPending(user)) throw invalidCode();
  const now = await consumeCode(user, ACTIVATE, code);

  await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: now } });
  const { token, expiresIn } = signSetupToken(user.id);
  return { setupToken: token, expiresIn };
}

/**
 * Sets the first password and logs the person in.
 * @param {{ setupToken: string, password: string }} input
 * @throws {AppError} 400 INVALID_SETUP_TOKEN
 */
export async function setPassword({ setupToken, password }) {
  const userId = verifySetupToken(setupToken);
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  // Only works while no password is set, so the token can't be replayed.
  const { count } = await prisma.user.updateMany({
    where: { id: userId, passwordHash: null, isActive: true, emailVerifiedAt: { not: null } },
    data: { passwordHash },
  });
  if (count === 0) {
    throw new AppError(
      400,
      'INVALID_SETUP_TOKEN',
      'This activation step has expired. Enter the code again or ask for a new one.',
    );
  }
  return startSession(userId);
}

// ── Forgot password ─────────────────────────────────────────

/**
 * "Forgot password?": emails a reset code to an activated account. An account still waiting
 * for activation gets a fresh activation code instead. Always looks the same to the caller.
 * @param {string} email lower-cased
 */
export async function forgotPassword(email) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (isActivated(user)) await issueCodeWithCooldown(user, RESET);
  else if (isPending(user)) await issueCodeWithCooldown(user, ACTIVATE);
}

/**
 * Checks the reset code and returns a short-lived reset token for choosing the new password.
 * @param {{ email: string, code: string }} input
 * @returns {Promise<{ resetToken: string, expiresIn: number }>}
 * @throws {AppError} 400 INVALID_CODE (same answer for every failure)
 */
export async function verifyResetCode({ email, code }) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!isActivated(user)) throw invalidCode();
  await consumeCode(user, RESET, code);

  const { token, expiresIn } = signResetToken(user);
  return { resetToken: token, expiresIn };
}

/**
 * Sets the new password, logs the person out everywhere else and starts a new session.
 * @param {{ resetToken: string, password: string }} input
 * @throws {AppError} 400 INVALID_RESET_TOKEN
 */
export async function resetPassword({ resetToken, password }) {
  let current;
  const userId = await verifyResetToken(resetToken, async (id) => {
    current = await prisma.user.findUnique({ where: { id } });
    return current?.isActive ? current : null;
  });
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  // Compare-and-set on the old hash: two requests with the same token can't both succeed.
  const { count } = await prisma.user.updateMany({
    where: { id: userId, passwordHash: current.passwordHash, isActive: true },
    data: { passwordHash },
  });
  if (count === 0) {
    throw new AppError(
      400,
      'INVALID_RESET_TOKEN',
      'This reset step has expired. Enter the code again or ask for a new one.',
    );
  }
  await revokeAllSessions(userId);
  return startSession(userId);
}
