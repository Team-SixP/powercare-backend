// 6-digit one-time codes. Stored as an HMAC keyed with a server secret, so a leaked
// table can't be brute-forced offline (a plain hash of 6 digits could be).
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';

export const CODE_TTL_MINUTES = 15;
export const MAX_ATTEMPTS = 5;
export const RESEND_COOLDOWN_SECONDS = 60;

/** A new code such as "048213" (leading zeros kept). */
export function generateCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/** @param {string} code */
export function hashCode(code) {
  return createHmac('sha256', env.JWT_ACCESS_SECRET).update(`otp:${code}`).digest('hex');
}

/**
 * @param {string} code what the user typed
 * @param {string} codeHash stored value
 */
export function codeMatches(code, codeHash) {
  const given = Buffer.from(hashCode(code), 'hex');
  const stored = Buffer.from(codeHash, 'hex');
  return given.length === stored.length && timingSafeEqual(given, stored);
}
