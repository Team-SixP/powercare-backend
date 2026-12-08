import QRCode from 'qrcode';
import { env } from '../../config/env.js';
import { prisma } from '../../config/prisma.js';
import { AppError } from '../../lib/AppError.js';
import { toPageMeta, toSkipTake } from '../../lib/pagination.js';
import { generateQrToken } from '../../lib/tokens.js';
import { assignmentInclude, toAssignmentResponse } from '../assignments/assignments.format.js';
import { toRecurrenceAlert } from '../recurrence/recurrence.service.js';
import { reportSummaryInclude, toReportSummary } from '../reports/reports.service.js';
import { toUserResponse, userWithEstates } from '../users/users.service.js';

const forbidden = () => new AppError(403, 'FORBIDDEN', 'You do not have access to this estate');

/**
 * null means all estates (admins).
 * @param {{ id: string, role: string }} user
 * @returns {Promise<string[] | null>}
 */
export async function getVisibleEstateIds(user) {
  if (user.role === 'ADMIN') return null;
  const links = await prisma.estateStaff.findMany({
    where: { userId: user.id },
    select: { estateId: true },
  });
  return links.map((link) => link.estateId);
}

/**
 * Prisma where-clause on estateId, optionally narrowed to one estate.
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
 * @param {{ id: string, role: string }} user
 * @param {string} estateId
 */
export async function canSeeEstate(user, estateId) {
  const visible = await getVisibleEstateIds(user);
  return visible === null || visible.includes(estateId);
}

/**
 * Creates the row with schema defaults if it's missing, so nothing is hard-coded here.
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
 * For the "Assign technician" picker: active technicians with their open jobs, fewest first.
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
    .map((technician) => ({
      id: technician.id,
      fullName: technician.fullName,
      phone: technician.phone,
      openJobs: technician._count.assignmentsTaken,
    }))
    .sort((a, b) => a.openJobs - b.openJobs || a.fullName.localeCompare(b.fullName));
}

// ───────────────────────────── Estates ─────────────────────────────

const notFound = (what) => new AppError(404, 'NOT_FOUND', `${what} not found`);
const alreadyExists = (message) => new AppError(409, 'ALREADY_EXISTS', message);
const isUniqueClash = (err) => err?.code === 'P2002';

const estateInclude = { buildings: { select: { _count: { select: { units: true } } } } };

function toEstate(estate) {
  return {
    id: estate.id,
    name: estate.name,
    address: estate.address,
    city: estate.city,
    state: estate.state,
    buildingCount: estate.buildings.length,
    unitCount: estate.buildings.reduce((sum, building) => sum + building._count.units, 0),
    createdAt: estate.createdAt,
  };
}

// 404 (not 403) for estates the user isn't linked to.
async function findVisibleEstate(user, estateId) {
  const estate = await prisma.estate.findUnique({
    where: { id: estateId },
    include: estateInclude,
  });
  if (!estate || !(await canSeeEstate(user, estateId))) throw notFound('Estate');
  return estate;
}

/**
 * @param {{ id: string, role: string }} user
 * @param {{ page: number, pageSize: number }} query
 */
export async function listEstates(user, query) {
  const visible = await getVisibleEstateIds(user);
  const where = visible ? { id: { in: visible } } : {};
  const [rows, total] = await prisma.$transaction([
    prisma.estate.findMany({
      where,
      include: estateInclude,
      orderBy: { name: 'asc' },
      ...toSkipTake(query),
    }),
    prisma.estate.count({ where }),
  ]);
  return { data: rows.map(toEstate), meta: toPageMeta(query, total) };
}

/**
 * @param {{ id: string, role: string }} user
 * @param {string} estateId
 */
export async function getEstate(user, estateId) {
  return toEstate(await findVisibleEstate(user, estateId));
}

/**
 * @param {{ name: string, address: string, city: string, state: string }} input
 */
export async function createEstate(input) {
  const estate = await prisma.estate.create({
    data: { ...input, settings: { create: {} } },
    include: estateInclude,
  });
  return toEstate(estate);
}

/**
 * @param {string} estateId
 * @param {{ name?: string, address?: string, city?: string, state?: string }} changes
 */
export async function updateEstate(estateId, changes) {
  try {
    const estate = await prisma.estate.update({
      where: { id: estateId },
      data: changes,
      include: estateInclude,
    });
    return toEstate(estate);
  } catch (err) {
    if (err.code === 'P2025') throw notFound('Estate');
    throw err;
  }
}

const settingsFields = ({
  groupingWindowMinutes,
  recurrenceThreshold,
  recurrenceWindowDays,
  gridOutageMinBuildings,
}) => ({
  groupingWindowMinutes,
  recurrenceThreshold,
  recurrenceWindowDays,
  gridOutageMinBuildings,
});

/**
 * @param {{ id: string, role: string }} user
 * @param {string} estateId
 */
export async function getSettings(user, estateId) {
  await findVisibleEstate(user, estateId);
  return settingsFields(await getEstateSettings(estateId));
}

/**
 * Applies to reports received from now on.
 * @param {{ id: string, role: string }} user manager or admin
 * @param {string} estateId
 * @param {object} changes only the fields to change
 */
export async function updateSettings(user, estateId, changes) {
  await findVisibleEstate(user, estateId);
  const settings = await prisma.estateSettings.upsert({
    where: { estateId },
    create: { estateId, ...changes },
    update: changes,
  });
  return settingsFields(settings);
}

// ───────────────────────────── Estate staff ─────────────────────────────

/**
 * @param {{ id: string, role: string }} user manager or admin
 * @param {string} estateId
 * @param {{ role?: 'MANAGER'|'TECHNICIAN' }} query
 */
export async function listEstateStaff(user, estateId, { role }) {
  await findVisibleEstate(user, estateId);
  const staff = await prisma.user.findMany({
    where: { estateRoles: { some: { estateId } }, ...(role && { role }) },
    include: userWithEstates,
    orderBy: { fullName: 'asc' },
  });
  return staff.map(toUserResponse);
}

/**
 * Linking twice is fine.
 * @param {string} estateId
 * @param {string} userId
 * @throws {AppError} 404 NOT_FOUND, 400 INVALID_STAFF_ROLE for admins
 */
export async function addEstateStaff(estateId, userId) {
  const [estate, person] = await Promise.all([
    prisma.estate.findUnique({ where: { id: estateId }, select: { id: true } }),
    prisma.user.findUnique({ where: { id: userId }, select: { role: true } }),
  ]);
  if (!estate) throw notFound('Estate');
  if (!person) throw notFound('User');
  if (person.role === 'ADMIN') {
    throw new AppError(
      400,
      'INVALID_STAFF_ROLE',
      'Admins see every estate; only managers and technicians are linked',
    );
  }
  await prisma.estateStaff.upsert({
    where: { userId_estateId: { userId, estateId } },
    create: { userId, estateId },
    update: {},
  });
}

/**
 * Their existing jobs stay so a manager can reassign them.
 * @param {string} estateId
 * @param {string} userId
 */
export async function removeEstateStaff(estateId, userId) {
  await prisma.estateStaff.deleteMany({ where: { estateId, userId } });
}

// ───────────────────────────── Buildings and flats ─────────────────────────────

/** null until APP_URL (the frontend) is set. */
export const reportUrlFor = (qrToken, appUrl = env.APP_URL) =>
  appUrl ? `${appUrl}/report/${qrToken}` : null;

// "Flat 2" before "Flat 10", "Block A" before "Block B".
const naturally = (a, b) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });

function toBuilding(building) {
  return {
    id: building.id,
    estateId: building.estateId,
    name: building.name,
    unitCount: building._count.units,
    qrToken: building.qrToken,
    reportUrl: reportUrlFor(building.qrToken),
    createdAt: building.createdAt,
  };
}

/**
 * @param {{ id: string, role: string }} user
 * @param {string} estateId
 */
export async function listBuildings(user, estateId) {
  await findVisibleEstate(user, estateId);
  const buildings = await prisma.building.findMany({
    where: { estateId },
    include: { _count: { select: { units: true } } },
  });
  return buildings.map(toBuilding).sort((a, b) => naturally(a.name, b.name));
}

/**
 * The building's QR code is for common-area reports.
 * @param {{ id: string, role: string }} user
 * @param {string} estateId
 * @param {{ name: string }} input
 * @throws {AppError} 409 ALREADY_EXISTS for a name already used in the estate
 */
export async function createBuilding(user, estateId, { name }) {
  await findVisibleEstate(user, estateId);
  try {
    const building = await prisma.building.create({
      data: { estateId, name, qrToken: generateQrToken() },
      include: { _count: { select: { units: true } } },
    });
    return toBuilding(building);
  } catch (err) {
    if (isUniqueClash(err))
      throw alreadyExists(`This estate already has a building called "${name}"`);
    throw err;
  }
}

async function findVisibleBuilding(user, buildingId) {
  const building = await prisma.building.findUnique({
    where: { id: buildingId },
    include: { estate: { select: { name: true } } },
  });
  if (!building || !(await canSeeEstate(user, building.estateId))) throw notFound('Building');
  return building;
}

async function findVisibleUnit(user, unitId) {
  const unit = await prisma.unit.findUnique({
    where: { id: unitId },
    include: { building: { include: { estate: { select: { name: true } } } } },
  });
  if (!unit || !(await canSeeEstate(user, unit.building.estateId))) throw notFound('Flat');
  return unit;
}

function toUnit(unit) {
  return {
    id: unit.id,
    buildingId: unit.buildingId,
    label: unit.label,
    qrToken: unit.qrToken,
    reportUrl: reportUrlFor(unit.qrToken),
    openReportCount: unit._count.reports,
    hasOpenRecurrenceAlert: unit._count.recurrenceAlerts > 0,
    createdAt: unit.createdAt,
  };
}

const unitCounts = {
  _count: {
    select: {
      reports: { where: { status: { not: 'RESOLVED' } } },
      recurrenceAlerts: { where: { status: { not: 'CLOSED' } } },
    },
  },
};

/**
 * Includes each flat's open reports and whether it has an active recurrence alert.
 * @param {{ id: string, role: string }} user
 * @param {string} buildingId
 */
export async function listUnits(user, buildingId) {
  await findVisibleBuilding(user, buildingId);
  const units = await prisma.unit.findMany({ where: { buildingId }, include: unitCounts });
  return units.map(toUnit).sort((a, b) => naturally(a.label, b.label));
}

/**
 * @param {{ id: string, role: string }} user
 * @param {string} buildingId
 * @param {{ label: string }} input
 * @throws {AppError} 409 ALREADY_EXISTS for a label already used in the building
 */
export async function createUnit(user, buildingId, { label }) {
  const building = await findVisibleBuilding(user, buildingId);
  try {
    const unit = await prisma.unit.create({
      data: { buildingId, label, qrToken: generateQrToken() },
      include: unitCounts,
    });
    return toUnit(unit);
  } catch (err) {
    if (isUniqueClash(err)) throw alreadyExists(`${building.name} already has a flat "${label}"`);
    throw err;
  }
}

// ───────────────────────────── QR codes ─────────────────────────────

const slug = (...parts) =>
  parts
    .join('-')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/**
 * Where a printed QR code should send people: the frontend asking for the image, when it is on
 * the CORS allowlist (so a developer on localhost gets codes that open their own app), otherwise
 * APP_URL.
 * @param {string | undefined} origin the request's Origin header
 * @returns {string | null}
 */
export function qrAppUrl(origin, allowed = env.CORS_ORIGINS, appUrl = env.APP_URL) {
  return origin && allowed.includes(origin) ? origin : (appUrl ?? null);
}

async function renderQr(qrToken, format, name, appUrl) {
  const url = reportUrlFor(qrToken, appUrl);
  if (!url) {
    throw new AppError(
      503,
      'QR_NOT_CONFIGURED',
      'QR codes need the frontend address (APP_URL) to be set on the server',
    );
  }
  const options = { errorCorrectionLevel: 'M', margin: 2 };
  const body =
    format === 'svg'
      ? await QRCode.toString(url, { ...options, type: 'svg' })
      : await QRCode.toBuffer(url, { ...options, type: 'png', width: 600 });
  return {
    body,
    contentType: format === 'svg' ? 'image/svg+xml' : 'image/png',
    filename: `qr-${slug(name)}.${format}`,
  };
}

/**
 * @param {{ id: string, role: string }} user
 * @param {string} buildingId
 * @param {'png'|'svg'} format
 * @param {string | null} [appUrl] frontend the code opens (see qrAppUrl)
 */
export async function getBuildingQr(user, buildingId, format, appUrl = env.APP_URL) {
  const building = await findVisibleBuilding(user, buildingId);
  const name = `${building.estate.name} ${building.name} common area`;
  return renderQr(building.qrToken, format, name, appUrl);
}

/**
 * @param {{ id: string, role: string }} user
 * @param {string} unitId
 * @param {'png'|'svg'} format
 * @param {string | null} [appUrl] frontend the code opens (see qrAppUrl)
 */
export async function getUnitQr(user, unitId, format, appUrl = env.APP_URL) {
  const unit = await findVisibleUnit(user, unitId);
  const name = `${unit.building.estate.name} ${unit.building.name} ${unit.label}`;
  return renderQr(unit.qrToken, format, name, appUrl);
}

// ───────────────────────────── Flat history ─────────────────────────────

/**
 * Reports, jobs (direct or through an incident) and recurrence alerts, newest first.
 * @param {{ id: string, role: string }} user
 * @param {string} unitId
 */
export async function getUnitHistory(user, unitId) {
  const unit = await findVisibleUnit(user, unitId);
  const [reports, jobs, alerts] = await Promise.all([
    prisma.report.findMany({
      where: { unitId },
      include: reportSummaryInclude,
      orderBy: [{ createdAt: 'desc' }, { number: 'desc' }],
    }),
    prisma.assignment.findMany({
      where: {
        OR: [{ report: { unitId } }, { incident: { reports: { some: { unitId } } } }],
      },
      include: assignmentInclude,
      orderBy: { assignedAt: 'desc' },
    }),
    prisma.recurrenceAlert.findMany({
      where: { unitId },
      include: {
        unit: { include: { building: { select: { name: true, estateId: true } } } },
        acknowledgedBy: { select: { id: true, fullName: true } },
      },
      orderBy: { lastOccurrenceAt: 'desc' },
    }),
  ]);
  return {
    unit: {
      id: unit.id,
      label: unit.label,
      buildingName: unit.building.name,
      estateName: unit.building.estate.name,
    },
    reports: reports.map(toReportSummary),
    jobs: jobs.map(toAssignmentResponse),
    recurrenceAlerts: alerts.map(toRecurrenceAlert),
  };
}
