// users schemas: Zod schemas for staff accounts.
import { z } from 'zod';
import { pageQuery } from '../../lib/pagination.js';

const staffRole = z.enum(['ADMIN', 'MANAGER', 'TECHNICIAN']);
const fullName = z.string().trim().min(2, 'must be at least 2 characters').max(100);
const phone = z
  .string()
  .transform((input) => input.replace(/[\s()-]/g, ''))
  .pipe(z.string().regex(/^\+?\d{10,15}$/, 'must be a phone number, e.g. 08031234567'));

export const userIdParams = z.object({ userId: z.uuid('must be a valid id') });

export const listUsersQuery = z.object({
  role: staffRole.optional(),
  estateId: z.uuid().optional(),
  search: z.string().trim().max(100).optional(),
  ...pageQuery,
});

const email = z.string().trim().toLowerCase().pipe(z.email('must be a valid email address'));

export const createUserBody = z.object({
  fullName,
  email,
  phone: phone.optional(),
  role: staffRole,
  estateIds: z.array(z.uuid()).max(50).default([]),
});

export const updateUserBody = z
  .object({
    fullName: fullName.optional(),
    email: email.optional(),
    phone: phone.nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((changes) => Object.keys(changes).length > 0, 'send at least one field');
