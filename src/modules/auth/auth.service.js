// auth service: login, refresh-token rotation, logout and the current user.
import bcrypt from 'bcryptjs';
import { env } from '../../config/env.js';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../lib/AppError.js';
import { generateRefreshToken, hashToken, signAccessToken } from '../../lib/tokens.js';
import { toUserResponse, userWithEstates } from '../users/users.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
export const BCRYPT_ROUNDS = env.NODE_ENV === 'test' ? 4 : 12;

// Compared against when the email is unknown, so both cases take the same time.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', BCRYPT_ROUNDS);

const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
const invalidSession = () => new AppError(401, 'UNAUTHORIZED', 'Session expired, please log in');

/**
 * Stores a new refresh token for the user and returns the raw value (for the cookie).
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
 * Checks email and password and starts a session.
 * @param {{ email: string, password: string }} credentials email already lower-cased
 * @returns {Promise<{ accessToken: string, expiresIn: number, refreshToken: string, user: object }>}
 * @throws {AppError} 401 INVALID_CREDENTIALS, 403 ACCOUNT_DISABLED
 */
export async function login({ email, password }) {
  const user = await prisma.user.findUnique({ where: { email }, include: userWithEstates });
  const passwordOk = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (user && user.isActive && user.passwordHash === null) {
    throw new AppError(
      403,
      'EMAIL_NOT_VERIFIED',
      'Activate your account first with the code sent to your email',
    );
  }
  if (!user || !passwordOk) throw invalidCredentials();
  if (!user.isActive)
    throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been deactivated');

  // Housekeeping: drop this user's expired tokens.
  await prisma.refreshToken.deleteMany({
    where: { userId: user.id, expiresAt: { lt: new Date() } },
  });
  const refreshToken = await issueRefreshToken(prisma, user.id);
  return session(user, refreshToken);
}

/**
 * Starts a session for a user who has just proved who they are (e.g. after activation).
 * @param {string} userId
 */
export async function startSession(userId) {
  const user = await prisma.user.findUnique({ where: { id: userId }, include: userWithEstates });
  const refreshToken = await issueRefreshToken(prisma, user.id);
  return session(user, refreshToken);
}

/**
 * Swaps a refresh token for a new access token and a new refresh token (rotation).
 * Presenting a token that was already used revokes every session of that user, because it
 * means the token was probably stolen.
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
 * Ends the session that owns this refresh token. Unknown or missing tokens are ignored.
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
 * Revokes every active refresh token of a user (used on token theft and when deactivating).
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
 * The logged-in user, read fresh from the database.
 * @param {string} userId
 * @throws {AppError} 401 UNAUTHORIZED if the account no longer exists or is disabled
 */
export async function getCurrentUser(userId) {
  const user = await prisma.user.findUnique({ where: { id: userId }, include: userWithEstates });
  if (!user || !user.isActive) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  return toUserResponse(user);
}

/**
 * Who is opening a live-update stream, from the refresh cookie (EventSource can't send an
 * Authorization header). The token is checked but not rotated.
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
