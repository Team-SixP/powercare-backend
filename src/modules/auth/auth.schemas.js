// auth schemas: Zod schemas for login.
import { z } from 'zod';

export const loginBody = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('must be a valid email address')),
  password: z.string().min(1, 'is required').max(200),
});
