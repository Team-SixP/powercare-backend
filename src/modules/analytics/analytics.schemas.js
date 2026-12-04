// analytics schemas: Zod schemas for the dashboard figures.
import { z } from 'zod';

const MAX_PERIOD_DAYS = 366;
const date = z.iso
  .datetime({ offset: true })
  .transform((v) => new Date(v))
  .optional();

export const summaryQuery = z
  .object({ estateId: z.uuid('must be a valid id'), from: date, to: date })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    message: 'from must be before to',
    path: ['from'],
  })
  .refine(
    (q) => {
      const to = q.to ?? new Date();
      return !q.from || to.getTime() - q.from.getTime() <= MAX_PERIOD_DAYS * 86_400_000;
    },
    { message: `the period can be at most ${MAX_PERIOD_DAYS} days`, path: ['from'] },
  );
