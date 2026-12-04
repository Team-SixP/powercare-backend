// Helpers for tests that need the real Postgres database (CI runs one; locally set
// DATABASE_URL to a throwaway database with the migrations applied).
import { randomBytes, randomUUID } from 'node:crypto';
import { describe } from '@jest/globals';
import { prisma } from '../../src/config/prisma.js';

// Reachable and migrated (another project's Postgres on the same port doesn't count).
const reachable =
  await prisma.$queryRaw`SELECT to_regclass('public.incidents') IS NOT NULL AS ok`.then(
    ([row]) => row.ok === true,
    () => false,
  );
if (!reachable && process.env.CI) throw new Error('These tests need the migrated Postgres in CI');
if (!reachable) {
  process.stderr.write('No migrated test database: database tests are skipped\n');
}

/** describe() for tests that need the database; skipped locally when there is none. */
export const describeDb = reachable ? describe : describe.skip;

const token = () => randomBytes(12).toString('base64url');

/**
 * A throwaway estate with Blocks A–C. Block B has 12 flats (1A…4C), A and C have 4.
 * @param {object} [settings] EstateSettings overrides
 */
export async function createEstate(settings = {}) {
  const estate = await prisma.estate.create({
    data: {
      name: `Test Estate ${randomUUID().slice(0, 8)}`,
      address: '1 Test Road',
      city: 'Lagos',
      state: 'Lagos',
      settings: { create: settings },
    },
  });
  const labels = (n) =>
    Array.from({ length: n }, (_, i) => `${Math.floor(i / 3) + 1}${'ABC'[i % 3]}`);
  const buildings = {};
  for (const [name, count] of [
    ['Block A', 4],
    ['Block B', 12],
    ['Block C', 4],
  ]) {
    const b = await prisma.building.create({
      data: {
        estateId: estate.id,
        name,
        qrToken: token(),
        units: { create: labels(count).map((label) => ({ label, qrToken: token() })) },
      },
      include: { units: { orderBy: { label: 'asc' } } },
    });
    buildings[name.slice(-1)] = b;
  }
  return { estate, buildings };
}

/**
 * A staff account (optionally linked to an estate).
 * @param {'MANAGER'|'TECHNICIAN'|'ADMIN'} role
 * @param {string} [estateId]
 */
export function createStaff(role, estateId) {
  return prisma.user.create({
    data: {
      fullName: `Test ${role}`,
      email: `${randomUUID()}@test.local`,
      role,
      passwordHash: 'x',
      ...(estateId && { estateRoles: { create: { estateId } } }),
    },
  });
}

/**
 * Saves a report the way the public endpoint does (without running any handler).
 * @param {{ building: object, unit?: object|null, category?: string, description?: string,
 *   createdAt?: Date, isPotentiallyDangerous?: boolean, keywordFlags?: string[] }} input
 */
export function createReport({
  building,
  unit = null,
  category = 'NO_POWER',
  description = 'No light since 7pm',
  createdAt = new Date(),
  isPotentiallyDangerous = false,
  keywordFlags = [],
}) {
  return prisma.report.create({
    data: {
      estateId: building.estateId,
      buildingId: building.id,
      unitId: unit?.id ?? null,
      trackingCodeHash: 'x',
      channel: 'QR',
      category,
      description,
      isPotentiallyDangerous,
      keywordFlags,
      createdAt,
      statusHistory: { create: { fromStatus: null, toStatus: 'REPORTED' } },
      triage: { create: { status: 'PENDING' } },
    },
  });
}

/** Removes everything created for an estate (and the given users). */
export async function cleanup(estateId, userIds = []) {
  await prisma.assignment.deleteMany({
    where: { OR: [{ report: { estateId } }, { incident: { estateId } }] },
  });
  await prisma.report.deleteMany({ where: { estateId } });
  await prisma.incident.deleteMany({ where: { estateId } });
  await prisma.estate.delete({ where: { id: estateId } });
  if (userIds.length > 0) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

export const minutesAgo = (m, from = new Date()) => new Date(from.getTime() - m * 60_000);
export const daysAgo = (d, from = new Date()) => new Date(from.getTime() - d * 86_400_000);
export { prisma };
