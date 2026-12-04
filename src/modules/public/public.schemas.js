// public schemas: QR token, report submission (multipart text fields) and tracking.
import { z } from 'zod';
import { FAULT_CATEGORIES, values } from '../../lib/choices.js';

// Multipart sends empty inputs as "": treat them as not given.
const blankToUndefined = (schema) =>
  z.preprocess(
    (input) => (typeof input === 'string' && input.trim() === '' ? undefined : input),
    schema,
  );

export const qrTokenParams = z.object({
  qrToken: z.string().regex(/^[\w-]{8,64}$/, 'is not a valid QR code'),
});

/** Nigerian mobile numbers: 08031234567, +2348031234567 or 2348031234567. Stored as +234… */
const nigerianPhone = z
  .string()
  .transform((phone) => phone.replace(/[\s()-]/g, ''))
  .pipe(
    z
      .string()
      .regex(/^(\+?234|0)[789][01]\d{8}$/, 'must be a Nigerian mobile number, e.g. 08031234567'),
  )
  .transform((phone) => `+234${phone.replace(/^(\+?234|0)/, '')}`);

export const createReportBody = z.object({
  qrToken: z.string().regex(/^[\w-]{8,64}$/, 'is not a valid QR code'),
  category: z.enum(values(FAULT_CATEGORIES)),
  description: z.string().trim().min(10, 'must be at least 10 characters').max(2000),
  reporterName: blankToUndefined(z.string().trim().max(100).optional()),
  reporterPhone: blankToUndefined(nigerianPhone.optional()),
});

export const trackBody = z.object({
  reference: z
    .string()
    .trim()
    .regex(/^PCN-\d{6,9}$/i, 'must look like PCN-000123')
    .transform((reference) => reference.toUpperCase()),
  trackingCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{3}-?[A-Za-z0-9]{3}$/, 'must look like K7P-29Q'),
});
