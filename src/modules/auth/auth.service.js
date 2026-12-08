import bcrypt from 'bcryptjs';
import { env } from '../../config/env.js';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../lib/AppError.js';
import { generateRefreshToken, hashToken, signAccessToken } from '../../lib/tokens.js';
import { toUserResponse, userWithEstates } from '../users/users.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
export const BCRYPT_ROUNDS = env.NODE_ENV === 'test' ? 4 : 12;

// Compared against when the account is unknown, so both cases take the same time.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', BCRYPT_ROUNDS);

const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Email, phone number or password is incorrect');
const invalidSession = () => new AppError(401, 'UNAUTHORIZED', 'Session expired, please log in');

/**
 * Stores a new refresh token and returns the raw value for the cookie.
 * @param {import('@prisma/client').Prisma.TransactionClient} db
 * @param {string} userId
 */
async function issueRefreshToken(db, userId) {
  const refreshToken = generateRefreshToken();
  await db.refreshToken.create({
    data: {
      userId,
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * DAY_MS),
    },
  });
  return refreshToken;
}

function session(user, refreshToken) {
  const { token, expiresIn } = signAccessToken(user);
  return { accessToken: token, expiresIn, refreshToken, user: toUserResponse(user) };
}

/**
 * @param {{ account: { email: string } | { phone: string }, password: string }} credentials
 *   account from loginBody: a lower-cased email or a +234… phone number
 * @returns {Promise<{ accessToken: string, expiresIn: number, refreshToken: string, user: object }>}
 * @throws {AppError} 401 INVALID_CREDENTIALS, 403 ACCOUNT_DISABLED
 */
export async function login({ account, password }) {
  const user = await prisma.user.findUnique({ where: account, include: userWithEstates });
  // A pending account (no password yet) fails here too, with the same answer as a wrong
  // password, so login can't be used to find out which emails or numbers are staff accounts.
  const passwordOk = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !passwordOk) throw invalidCredentials();
  if (!user.isActive)
    throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been deactivated');

  // Drop this user's expired tokens while we're here.
  await prisma.refreshToken.deleteMany({
    where: { userId: user.id, expiresAt: { lt: new Date() } },
  });
  const refreshToken = await issueRefreshToken(prisma, user.id);
  return session(user, refreshToken);
}

/**
 * For a user who has already proved who they are (e.g. after activation).
 * @param {string} userId
 */
export async function startSession(userId) {
  const user = await prisma.user.findUnique({ where: { id: userId }, include: userWithEstates });
  const refreshToken = await issueRefreshToken(prisma, user.id);
  return session(user, refreshToken);
}

/**
 * Rotates the refresh token. Reusing an already-used token revokes all the user's sessions,
 * since it was probably stolen.
 * @param {string | undefined} refreshToken raw value from the cookie
 * @throws {AppError} 401 UNAUTHORIZED
 */
export async function refresh(refreshToken) {
  if (!refreshToken) throw invalidSession();
  const now = new Date();

  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(refreshToken) },
    include: { user: { include: userWithEstates } },
  });
  if (!stored) throw invalidSession();

  if (stored.revokedAt) {
    await revokeAllSessions(stored.userId, now);
    logger.warn({ userId: stored.userId }, 'Refresh token reuse detected; all sessions revoked');
    throw invalidSession();
  }
  if (stored.expiresAt <= now || !stored.user.isActive) throw invalidSession();

  const newRefreshToken = await prisma.$transaction(async (tx) => {
    // Only one request can claim a token, even if two arrive at once.
    const { count } = await tx.refreshToken.updateMany({
      where: { id: stored.id, revokedAt: null },
      data: { revokedAt: now },
    });
    if (count === 0) return null;
    return issueRefreshToken(tx, stored.userId);
  });
  if (!newRefreshToken) {
    await revokeAllSessions(stored.userId, now);
    logger.warn({ userId: stored.userId }, 'Refresh token used twice; all sessions revoked');
    throw invalidSession();
  }
  return session(stored.user, newRefreshToken);
}

/**
 * Unknown or missing tokens are ignored.
 * @param {string | undefined} refreshToken
 */
export async function logout(refreshToken) {
  if (!refreshToken) return;
  await prisma.refreshToken.updateMany({
    where: { tokenHash: hashToken(refreshToken), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/**
 * Used on token theft and when deactivating an account.
 * @param {string} userId
 * @param {Date} [at]
 */
export async function revokeAllSessions(userId, at = new Date()) {
  await prisma.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: at },
  });
}

/**
 * Read fresh from the database, not from the JWT.
 * @param {string} userId
 * @throws {AppError} 401 UNAUTHORIZED if the account no longer exists or is disabled
 */
export async function getCurrentUser(userId) {
  const user = await prisma.user.findUnique({ where: { id: userId }, include: userWithEstates });
  if (!user || !user.isActive) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  return toUserResponse(user);
}

/**
 * Uses the refresh cookie because EventSource can't send an Authorization header.
 * The token is checked but not rotated.
 * @param {string | undefined} refreshToken raw value from the cookie
 * @returns {Promise<{ id: string, role: string }>}
 * @throws {AppError} 401 UNAUTHORIZED
 */
export async function authenticateStream(refreshToken) {
  if (!refreshToken) throw invalidSession();
  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(refreshToken) },
    include: { user: { select: { id: true, role: true, isActive: true } } },
  });
  if (!stored || stored.revokedAt || stored.expiresAt <= new Date() || !stored.user.isActive) {
    throw invalidSession();
  }
  return { id: stored.user.id, role: stored.user.role };
}
