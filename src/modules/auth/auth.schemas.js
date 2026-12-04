// auth schemas: Zod schemas for login.
import { z } from 'zod';

const email = z.string().trim().toLowerCase().pipe(z.email('must be a valid email address'));

export const emailBody = z.object({ email });

export const verifyEmailBody = z.object({
  email,
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'must be the 6-digit code from the email'),
});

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

export const loginBody = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('must be a valid email address')),
  password: z.string().min(1, 'is required').max(200),
});
