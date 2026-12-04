// properties service: estates, buildings, units and their detection settings.
import { prisma } from '../../config/prisma.js';

/**
 * Detection settings for an estate. A missing row is created with the defaults from the
 * schema, so the values always come from EstateSettings and are never hard-coded here.
 * @param {string} estateId
 * @returns {Promise<{ groupingWindowMinutes: number, recurrenceThreshold: number,
 *   recurrenceWindowDays: number, gridOutageMinBuildings: number }>}
 */
export function getEstateSettings(estateId) {
  return prisma.estateSettings.upsert({
    where: { estateId },
    create: { estateId },
    update: {},
  });
}
