// Access tokens (JWT), refresh tokens and random codes.
import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError } from './AppError.js';

export const JWT_ISSUER = 'powercare-api';
export const JWT_AUDIENCE = 'powercare-web';

/**
 * Signs a short-lived access token.
 * @param {{ id: string, role: string }} user
 * @returns {{ token: string, expiresIn: number }} expiresIn is in seconds
 */
export function signAccessToken(user) {
  const token = jwt.sign({ role: user.role }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    subject: user.id,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    expiresIn: env.JWT_ACCESS_TTL,
  });
  const { iat, exp } = jwt.decode(token);
  return { token, expiresIn: exp - iat };
}

/**
 * Verifies an access token.
 * @param {string} token
 * @returns {{ id: string, role: string }}
 * @throws {AppError} 401 TOKEN_EXPIRED or UNAUTHORIZED
 */
export function verifyAccessToken(token) {
  try {
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    return { id: payload.sub, role: payload.role };
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      throw new AppError(401, 'TOKEN_EXPIRED', 'Access token expired');
    }
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid access token');
  }
}

const SETUP_AUDIENCE = 'powercare-setup';

/**
 * Short-lived token that proves the activation code was confirmed; used once to set the password.
 * @param {string} userId
 * @returns {{ token: string, expiresIn: number }}
 */
export function signSetupToken(userId) {
  const expiresIn = 15 * 60;
  const token = jwt.sign({ purpose: 'set-password' }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    subject: userId,
    issuer: JWT_ISSUER,
    audience: SETUP_AUDIENCE,
    expiresIn,
  });
  return { token, expiresIn };
}

/**
 * @param {string} token
 * @returns {string} the user id
 * @throws {AppError} 400 INVALID_SETUP_TOKEN
 */
export function verifySetupToken(token) {
  try {
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: SETUP_AUDIENCE,
    });
    if (payload.purpose !== 'set-password') throw new Error('wrong purpose');
    return payload.sub;
  } catch {
    throw new AppError(
      400,
      'INVALID_SETUP_TOKEN',
      'This activation step has expired. Enter the code again or ask for a new one.',
    );
  }
}

const RESET_AUDIENCE = 'powercare-reset';

/** Short fingerprint of the current password hash: a reset token dies once the password changes. */
const passwordFingerprint = (passwordHash) =>
  createHash('sha256').update(passwordHash).digest('hex').slice(0, 16);

/**
 * Short-lived token that proves the reset code was confirmed; works once, because it is tied
 * to the password it replaces.
 * @param {{ id: string, passwordHash: string }} user
 * @returns {{ token: string, expiresIn: number }}
 */
export function signResetToken(user) {
  const expiresIn = 15 * 60;
  const token = jwt.sign(
    { purpose: 'reset-password', pwv: passwordFingerprint(user.passwordHash) },
    env.JWT_ACCESS_SECRET,
    {
      algorithm: 'HS256',
      subject: user.id,
      issuer: JWT_ISSUER,
      audience: RESET_AUDIENCE,
      expiresIn,
    },
  );
  return { token, expiresIn };
}

const invalidResetToken = () =>
  new AppError(
    400,
    'INVALID_RESET_TOKEN',
    'This reset step has expired. Enter the code again or ask for a new one.',
  );

/**
 * @param {string} token
 * @param {(userId: string) => Promise<{ passwordHash: string|null }|null>} loadUser
 * @returns {Promise<string>} the user id
 * @throws {AppError} 400 INVALID_RESET_TOKEN
 */
export async function verifyResetToken(token, loadUser) {
  let payload;
  try {
    payload = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: RESET_AUDIENCE,
    });
  } catch {
    throw invalidResetToken();
  }
  if (payload.purpose !== 'reset-password') throw invalidResetToken();
  const user = await loadUser(payload.sub);
  if (!user?.passwordHash || passwordFingerprint(user.passwordHash) !== payload.pwv) {
    throw invalidResetToken();
  }
  return payload.sub;
}

/** A new random refresh token (shown to the browser only as an HttpOnly cookie). */
export function generateRefreshToken() {
  return randomBytes(48).toString('base64url');
}

/**
 * Hashes a high-entropy token for storage. SHA-256 is enough here because the token is
 * random (unlike passwords, which use bcrypt).
 * @param {string} token
 */
export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

/** A random, unguessable code for QR links (16 URL-safe characters). */
export function generateQrToken() {
  return randomBytes(12).toString('base64url');
}
