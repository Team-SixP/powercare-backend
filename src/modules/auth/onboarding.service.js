// Email codes for staff accounts:
// - activation: an admin creates the account, the person gets a 6-digit code, confirms it and
//   sets their own password (the admin never knows it);
// - password reset: "Forgot password?" sends a code, the person confirms it and sets a new one.
import bcrypt from 'bcryptjs';
import { env } from '../../config/env.js';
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

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);

const EMAIL_COPY = {
  [ACTIVATE]: {
    subject: (code) => `Your PowerCare activation code: ${code}`,
    intro: 'An account has been created for you on PowerCare NG.',
    codeLabel: 'Your activation code is',
    path: '/activate',
    button: 'Activate my account',
    steps: 'Enter your email and this code, then choose your password.',
    noButton: 'Open the PowerCare app and choose "Activate account".',
    ignore: 'If you were not expecting this email, you can ignore it.',
  },
  [RESET]: {
    subject: (code) => `Your PowerCare password reset code: ${code}`,
    intro: 'Someone asked to reset the password of your PowerCare NG account.',
    codeLabel: 'Your reset code is',
    path: '/reset-password',
    button: 'Reset my password',
    steps: 'Enter your email or phone number and this code, then choose a new password.',
    noButton: 'Open the PowerCare app and choose "Forgot password?".',
    ignore: "If this wasn't you, ignore this email: your password stays the same.",
  },
};

/**
 * With an app URL the email gets a button to the frontend page with the email prefilled.
 * The code itself never goes in the link.
 * @param {'VERIFY_EMAIL'|'RESET_PASSWORD'} purpose
 * @param {{ email: string, fullName: string }} user
 * @param {string} code
 * @param {string|null} [appUrl] frontend address (defaults to APP_URL; null = no button)
 */
export function buildCodeEmail(purpose, user, code, appUrl = env.APP_URL) {
  const copy = EMAIL_COPY[purpose];
  const link = appUrl ? `${appUrl}${copy.path}?email=${encodeURIComponent(user.email)}` : null;
  const expiry = `The code expires in ${CODE_TTL_MINUTES} minutes; you can ask for a new one from the same screen.`;

  const howTo = link
    ? `${copy.button}: ${link}\n${copy.steps}\n\n`
    : `${copy.noButton} ${copy.steps}\n\n`;
  const text =
    `Hello ${user.fullName},\n\n${copy.intro}\n\n${copy.codeLabel}: ${code}\n\n` +
    howTo +
    `${expiry}\n\n${copy.ignore}\n`;

  const button = link
    ? `<p style="margin:24px 0"><a href="${escapeHtml(link)}" style="background:#1a56db;color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none;font-weight:bold;display:inline-block">${copy.button}</a></p>
<p style="color:#555;font-size:13px">Or open this link: <a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`
    : `<p>${escapeHtml(copy.noButton)}</p>`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111;max-width:520px">
<p>Hello ${escapeHtml(user.fullName)},</p>
<p>${escapeHtml(copy.intro)}</p>
<p>${copy.codeLabel}:</p>
<p style="font-size:28px;font-weight:bold;letter-spacing:6px;margin:8px 0">${code}</p>
${button}
<p>${escapeHtml(copy.steps)}</p>
<p style="color:#555;font-size:13px">${escapeHtml(expiry)}<br>${escapeHtml(copy.ignore)}</p>
</div>`;

  return { to: user.email, subject: copy.subject(code), text, html };
}

/**
 * Cancels older codes of the same purpose, then emails a new one.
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
    await sendMail(buildCodeEmail(purpose, user, code));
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
  const coolingDown =
    latest && Date.now() - latest.createdAt.getTime() < RESEND_COOLDOWN_SECONDS * 1000;
  if (!coolingDown) await issueCode(user, purpose);
}

/**
 * Uses the code up. Every failure gives the same INVALID_CODE.
 * @throws {AppError} 400 INVALID_CODE
 */
async function consumeCode(user, purpose, code) {
  const now = new Date();
  const stored = await prisma.oneTimeCode.findFirst({
    where: { userId: user.id, purpose, consumedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: 'desc' },
  });
  if (!stored) throw invalidCode();

  // Count the attempt before checking the code, in one statement. Requests sent at the same
  // moment each take their own attempt, so at most MAX_ATTEMPTS guesses ever reach the check.
  const counted = await prisma.oneTimeCode.updateMany({
    where: { id: stored.id, consumedAt: null, attempts: { lt: MAX_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  });
  if (counted.count === 0) throw invalidCode();

  if (!codeMatches(code, stored.codeHash)) {
    // Too many wrong guesses burns the code. Checked in the database, not on the row read
    // above, which a parallel guess may already have made stale.
    await prisma.oneTimeCode.updateMany({
      where: { id: stored.id, consumedAt: null, attempts: { gte: MAX_ATTEMPTS } },
      data: { consumedAt: now },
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
 * Used when an admin creates an account or corrects its email.
 * @param {{ id: string, email: string, fullName: string }} user
 * @returns {Promise<boolean>} whether the email was sent
 */
export const sendActivationCode = (user) => issueCode(user, ACTIVATE);

/**
 * Only sends if the account is waiting for activation. The response is the same either way
 * so it can't be used to discover accounts.
 * @param {string} email lower-cased
 */
export async function resendActivationCode(email) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (isPending(user)) await issueCodeWithCooldown(user, ACTIVATE);
}

/**
 * On success the email counts as verified and a short-lived setup token is returned for
 * choosing the password.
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
 * The code always goes by email, also when the person typed their phone number. An account
 * still waiting for activation gets a fresh activation code instead. The response is the same
 * either way.
 * @param {{ email: string } | { phone: string }} account from forgotPasswordBody
 */
export async function forgotPassword(account) {
  const user = await prisma.user.findUnique({ where: account });
  if (isActivated(user)) await issueCodeWithCooldown(user, RESET);
  else if (isPending(user)) await issueCodeWithCooldown(user, ACTIVATE);
}

/**
 * @param {{ account: { email: string } | { phone: string }, code: string }} input
 * @returns {Promise<{ resetToken: string, expiresIn: number }>}
 * @throws {AppError} 400 INVALID_CODE (same answer for every failure)
 */
export async function verifyResetCode({ account, code }) {
  const user = await prisma.user.findUnique({ where: account });
  if (!isActivated(user)) throw invalidCode();
  await consumeCode(user, RESET, code);

  const { token, expiresIn } = signResetToken(user);
  return { resetToken: token, expiresIn };
}

/**
 * Also logs the person out everywhere else and starts a new session.
 * @param {{ resetToken: string, password: string }} input
 * @throws {AppError} 400 INVALID_RESET_TOKEN
 */
export async function resetPassword({ resetToken, password }) {
  let user;
  const userId = await verifyResetToken(resetToken, async (id) => {
    user = await prisma.user.findUnique({ where: { id } });
    return user?.isActive ? user : null;
  });
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  // Compare-and-set on the old hash: two requests with the same token can't both succeed.
  const { count } = await prisma.user.updateMany({
    where: { id: userId, passwordHash: user.passwordHash, isActive: true },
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
