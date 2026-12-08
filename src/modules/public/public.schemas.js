import { z } from 'zod';
import { FAULT_CATEGORIES, values } from '../../lib/choices.js';
import { phoneField } from '../../lib/phone.js';

// Multipart sends empty inputs as "": treat them as not given.
const blankToUndefined = (schema) =>
  z.preprocess(
    (input) => (typeof input === 'string' && input.trim() === '' ? undefined : input),
    schema,
  );

export const qrTokenParams = z.object({
  qrToken: z.string().regex(/^[\w-]{8,64}$/, 'is not a valid QR code'),
});

export const createReportBody = z.object({
  qrToken: z.string().regex(/^[\w-]{8,64}$/, 'is not a valid QR code'),
  category: z.enum(values(FAULT_CATEGORIES)),
  description: z.string().trim().min(10, 'must be at least 10 characters').max(2000),
  reporterName: blankToUndefined(z.string().trim().max(100).optional()),
  reporterPhone: blankToUndefined(phoneField.optional()),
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
