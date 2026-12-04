// analytics schemas: Zod schemas for the dashboard figures.
import { z } from 'zod';

const MAX_PERIOD_DAYS = 366;
const date = z.iso
  .datetime({ offset: true })
  .transform((text) => new Date(text))
  .optional();

export const summaryQuery = z
  .object({ estateId: z.uuid('must be a valid id'), from: date, to: date })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    message: 'from must be before to',
    path: ['from'],
  })
  .refine(
    (query) => {
      const to = query.to ?? new Date();
      return !query.from || to.getTime() - query.from.getTime() <= MAX_PERIOD_DAYS * 86_400_000;
    },
    { message: `the period can be at most ${MAX_PERIOD_DAYS} days`, path: ['from'] },
  );
