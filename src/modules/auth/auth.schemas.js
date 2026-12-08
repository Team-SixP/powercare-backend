import { z } from 'zod';
import { normalizePhone } from '../../lib/phone.js';

const email = z.string().trim().toLowerCase().pipe(z.email('must be a valid email address'));

const sixDigitCode = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'must be the 6-digit code from the email');

export const emailBody = z.object({ email });

export const verifyEmailBody = z.object({ email, code: sixDigitCode });

export const setPasswordBody = z.object({
  setupToken: z.string().min(1, 'is required'),
  // bcrypt only uses the first 72 bytes.
  password: z
    .string()
    .min(8, 'must be at least 8 characters')
    .refine((password) => Buffer.byteLength(password) <= 72, 'must be at most 72 bytes'),
});

export const resetPasswordBody = z.object({
  resetToken: z.string().min(1, 'is required'),
  password: z
    .string()
    .min(8, 'must be at least 8 characters')
    .refine((password) => Buffer.byteLength(password) <= 72, 'must be at most 72 bytes'),
});

/** An email (lower-cased) or a Nigerian mobile number (+234…), as a findUnique where clause. */
const accountField = z
  .string()
  .trim()
  .max(254)
  .transform((value, ctx) => {
    if (value.includes('@')) {
      const parsed = email.safeParse(value);
      if (parsed.success) return { email: parsed.data };
    } else {
      const phone = normalizePhone(value);
      if (phone) return { phone };
    }
    ctx.addIssue({
      code: 'custom',
      message: 'must be an email address or a Nigerian mobile number, e.g. 08031234567',
    });
    return z.NEVER;
  });

/**
 * Staff sign in with their email or their phone number. Reads `identifier`, or `email` from
 * older clients, and replaces both with `account`: { email } or { phone }, ready for a
 * findUnique where clause.
 * @param {import('zod').ZodRawShape} shape the other fields
 */
function withAccount(shape) {
  return z
    .object({ identifier: accountField.optional(), email: accountField.optional(), ...shape })
    .transform(({ identifier, email: legacyEmail, ...rest }, ctx) => {
      const account = identifier ?? legacyEmail;
      if (!account) {
        ctx.addIssue({ code: 'custom', path: ['identifier'], message: 'is required' });
        return z.NEVER;
      }
      return { ...rest, account };
    });
}

export const loginBody = withAccount({ password: z.string().min(1, 'is required').max(200) });

export const forgotPasswordBody = withAccount({});

export const verifyResetCodeBody = withAccount({ code: sixDigitCode });
