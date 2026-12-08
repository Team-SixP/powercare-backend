// Nigerian mobile numbers, used for staff logins and residents' contact numbers.
import { z } from 'zod';

const NIGERIAN_MOBILE = /^(\+?234|0)[789][01]\d{8}$/;

export const PHONE_MESSAGE = 'must be a Nigerian mobile number, e.g. 08031234567';

/**
 * 08031234567, +2348031234567 and 2348031234567 (spaces, dashes and brackets ignored) all
 * become "+2348031234567", so one number can only be stored one way.
 * @param {string} input
 * @returns {string | null} null when it isn't a Nigerian mobile number
 */
export function normalizePhone(input) {
  const compact = String(input).replace(/[\s()-]/g, '');
  if (!NIGERIAN_MOBILE.test(compact)) return null;
  return `+234${compact.replace(/^(\+?234|0)/, '')}`;
}

/** Zod field: validates and normalises to +234… */
export const phoneField = z.string().transform((input, ctx) => {
  const phone = normalizePhone(input);
  if (phone === null) {
    ctx.addIssue({ code: 'custom', message: PHONE_MESSAGE });
    return z.NEVER;
  }
  return phone;
});
