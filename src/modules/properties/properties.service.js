// properties service: estates, buildings, units and their detection settings.
import { prisma } from '../../config/prisma.js';
import { AppError } from '../../lib/AppError.js';

const forbidden = () => new AppError(403, 'FORBIDDEN', 'You do not have access to this estate');

/**
 * Estates a staff member may see: null means all (admins), otherwise the estates they are
 * linked to through EstateStaff.
 * @param {{ id: string, role: string }} user
 * @returns {Promise<string[] | null>}
 */
export async function getVisibleEstateIds(user) {
  if (user.role === 'ADMIN') return null;
  const links = await prisma.estateStaff.findMany({
    where: { userId: user.id },
    select: { estateId: true },
  });
  return links.map((l) => l.estateId);
}

/**
 * Prisma filter on estateId for what the user may see, optionally narrowed to one estate.
 * @param {{ id: string, role: string }} user
 * @param {string} [estateId] from the query string
 * @returns {Promise<{ estateId?: string | { in: string[] } }>}
 * @throws {AppError} 403 FORBIDDEN when estateId is given but not visible
 */
export async function estateFilter(user, estateId) {
  const visible = await getVisibleEstateIds(user);
  if (estateId) {
    if (visible && !visible.includes(estateId)) throw forbidden();
    return { estateId };
  }
  return visible ? { estateId: { in: visible } } : {};
}

/**
 * True when the user may see items of this estate.
 * @param {{ id: string, role: string }} user
 * @param {string} estateId
 */
export async function canSeeEstate(user, estateId) {
  const visible = await getVisibleEstateIds(user);
  return visible === null || visible.includes(estateId);
}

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

/**
 * Active technicians linked to an estate, with their open (not yet done) jobs, for the
 * "Assign technician" picker. Fewest open jobs first.
 * @param {{ id: string, role: string }} user manager or admin
 * @param {string} estateId
 * @throws {AppError} 404 NOT_FOUND for an estate the user can't see
 */
export async function listEstateTechnicians(user, estateId) {
  const estate = await prisma.estate.findUnique({ where: { id: estateId }, select: { id: true } });
  if (!estate || !(await canSeeEstate(user, estateId))) {
    throw new AppError(404, 'NOT_FOUND', 'Estate not found');
  }
  const technicians = await prisma.user.findMany({
    where: { role: 'TECHNICIAN', isActive: true, estateRoles: { some: { estateId } } },
    select: {
      id: true,
      fullName: true,
      phone: true,
      _count: {
        select: { assignmentsTaken: { where: { isActive: true, completedAt: null } } },
      },
    },
  });
  return technicians
    .map((t) => ({
      id: t.id,
      fullName: t.fullName,
      phone: t.phone,
      openJobs: t._count.assignmentsTaken,
    }))
    .sort((a, b) => a.openJobs - b.openJobs || a.fullName.localeCompare(b.fullName));
}
