// properties schemas: Zod schemas for estates, buildings and units.
import { z } from 'zod';

export const estateIdParams = z.object({ estateId: z.uuid('must be a valid id') });
