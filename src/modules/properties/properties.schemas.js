// properties schemas: Zod schemas for estates, staff links, buildings, flats and QR codes.
import { z } from 'zod';
import { pageQuery } from '../../lib/pagination.js';

const id = z.uuid('must be a valid id');
const text = (min, max) => z.string().trim().min(min).max(max);
const atLeastOne = (body) => Object.values(body).some((field) => field !== undefined);
const oneField = { message: 'send at least one field to change' };

export const estateIdParams = z.object({ estateId: id });
export const estateStaffParams = z.object({ estateId: id, userId: id });
export const buildingIdParams = z.object({ buildingId: id });
export const unitIdParams = z.object({ unitId: id });

export const listEstatesQuery = z.object({ ...pageQuery });

const estateFields = {
  name: text(2, 120),
  address: text(2, 200),
  city: text(2, 80),
  state: text(2, 80),
};
export const createEstateBody = z.object(estateFields).strict();
export const updateEstateBody = z
  .object({
    name: estateFields.name.optional(),
    address: estateFields.address.optional(),
    city: estateFields.city.optional(),
    state: estateFields.state.optional(),
  })
  .strict()
  .refine(atLeastOne, oneField);

const int = (min, max) => z.number().int().min(min).max(max).optional();
export const updateSettingsBody = z
  .object({
    groupingWindowMinutes: int(5, 240),
    recurrenceThreshold: int(2, 20),
    recurrenceWindowDays: int(7, 365),
    gridOutageMinBuildings: int(2, 50),
  })
  .strict()
  .refine(atLeastOne, oneField);

export const staffQuery = z.object({ role: z.enum(['MANAGER', 'TECHNICIAN']).optional() });
export const addStaffBody = z.object({ userId: id }).strict();

export const createBuildingBody = z.object({ name: text(1, 60) }).strict();
export const createUnitBody = z.object({ label: text(1, 20) }).strict();

export const qrQuery = z.object({ format: z.enum(['png', 'svg']).default('png') });
