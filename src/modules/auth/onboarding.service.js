// Staff onboarding: an admin creates the account, the person gets a 6-digit code by email,
// confirms it and sets their own password. The admin never knows the password.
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
import { signSetupToken, verifySetupToken } from '../../lib/tokens.js';
import { BCRYPT_ROUNDS, startSession } from './auth.service.js';

const PURPOSE = 'VERIFY_EMAIL';

const invalidCode = () =>
  new AppError(400, 'INVALID_CODE', 'The code is wrong or has expired. Ask for a new one.');

/** A user who still has to activate their account (no password yet). */
const isPending = (user) => user && user.isActive && user.passwordHash === null;

function activationEmail(user, code) {
  return {
    to: user.email,
    subject: `Your PowerCare activation code: ${code}`,
    text:
      `Hello ${user.fullName},\n\n` +
      `An account has been created for you on PowerCare NG.\n\n` +
      `Your activation code is: ${code}\n\n` +
      `Open the PowerCare app, choose "Activate account", enter your email and this code, then choose your password. ` +
      `The code expires in ${CODE_TTL_MINUTES} minutes; you can ask for a new one from the same screen.\n\n` +
      `If you were not expecting this email, you can ignore it.\n`,
  };
}

/**
 * Creates a new activation code (cancelling older ones) and emails it.
 * @param {{ id: string, email: string, fullName: string }} user
 * @returns {Promise<boolean>} whether the email was sent
 */
export async function sendActivationCode(user) {
  const code = generateCode();
  const now = new Date();
  await prisma.$transaction([
    prisma.oneTimeCode.updateMany({
      where: { userId: user.id, purpose: PURPOSE, consumedAt: null },
      data: { consumedAt: now },
    }),
    prisma.oneTimeCode.create({
      data: {
        userId: user.id,
        purpose: PURPOSE,
        codeHash: hashCode(code),
        expiresAt: new Date(now.getTime() + CODE_TTL_MINUTES * 60_000),
      },
    }),
  ]);
  try {
    await sendMail(activationEmail(user, code));
    return true;
  } catch (err) {
    logger.error(
      { err: { message: err.message, code: err.code }, userId: user.id },
      'Activation email failed',
    );
    return false;
  }
}

/**
 * Sends a new code if the email belongs to an account waiting for activation.
 * Always looks the same to the caller, so it can't be used to discover accounts.
 * @param {string} email lower-cased
 */
export async function resendActivationCode(email) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!isPending(user)) return;

  const latest = await prisma.oneTimeCode.findFirst({
    where: { userId: user.id, purpose: PURPOSE },
    orderBy: { createdAt: 'desc' },
  });
  const cooling =
    latest && Date.now() - latest.createdAt.getTime() < RESEND_COOLDOWN_SECONDS * 1000;
  if (cooling) return;
  await sendActivationCode(user);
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

  const now = new Date();
  const stored = await prisma.oneTimeCode.findFirst({
    where: { userId: user.id, purpose: PURPOSE, consumedAt: null, expiresAt: { gt: now } },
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
