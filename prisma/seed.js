// Seed: recreates the demo estate and staff. Safe to run again (upserts).
//   npm run db:seed
// Then `npm run demo:outage` fires 12 Block B outage reports (scripts/demo-outage.js).
import bcrypt from 'bcryptjs';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import { generateQrToken } from '../src/lib/tokens.js';

const ESTATE = {
  name: 'Sunrise Estate',
  address: '12 Admiralty Way',
  city: 'Lekki',
  state: 'Lagos',
};
const BUILDINGS = ['Block A', 'Block B', 'Block C'];
const FLOORS = 4;
const FLATS_PER_FLOOR = ['A', 'B', 'C'];

const STAFF = [
  { fullName: 'Ada Okafor', email: 'admin@powercare.test', role: 'ADMIN' },
  { fullName: 'Amaka Obi', email: 'manager@powercare.test', role: 'MANAGER' },
  { fullName: 'Chidi Eze', email: 'tech1@powercare.test', role: 'TECHNICIAN' },
  { fullName: 'Musa Bello', email: 'tech2@powercare.test', role: 'TECHNICIAN' },
];

async function main() {
  if (!env.SEED_PASSWORD) {
    throw new Error('Set SEED_PASSWORD in .env (at least 8 characters) before seeding.');
  }
  const passwordHash = await bcrypt.hash(env.SEED_PASSWORD, 12);

  let estate = await prisma.estate.findFirst({ where: { name: ESTATE.name } });
  estate ??= await prisma.estate.create({ data: ESTATE });
  await prisma.estateSettings.upsert({
    where: { estateId: estate.id },
    update: {},
    create: { estateId: estate.id },
  });

  let unitCount = 0;
  for (const buildingName of BUILDINGS) {
    const building = await prisma.building.upsert({
      where: { estateId_name: { estateId: estate.id, name: buildingName } },
      update: {},
      create: { estateId: estate.id, name: buildingName, qrToken: generateQrToken() },
    });
    for (let floor = 1; floor <= FLOORS; floor++) {
      for (const letter of FLATS_PER_FLOOR) {
        const label = `${floor}${letter}`;
        await prisma.unit.upsert({
          where: { buildingId_label: { buildingId: building.id, label } },
          update: {},
          create: { buildingId: building.id, label, qrToken: generateQrToken() },
        });
        unitCount++;
      }
    }
  }

  for (const person of STAFF) {
    const user = await prisma.user.upsert({
      where: { email: person.email },
      update: {
        fullName: person.fullName,
        role: person.role,
        passwordHash,
        isActive: true,
        emailVerifiedAt: new Date(),
      },
      create: { ...person, passwordHash, emailVerifiedAt: new Date() },
    });
    // Admins see every estate, so only managers and technicians are linked.
    if (person.role !== 'ADMIN') {
      await prisma.estateStaff.upsert({
        where: { userId_estateId: { userId: user.id, estateId: estate.id } },
        update: {},
        create: { userId: user.id, estateId: estate.id },
      });
    }
  }

  // eslint-disable-next-line no-console -- CLI output
  console.log(
    `Seeded ${ESTATE.name}: ${BUILDINGS.length} buildings, ${unitCount} units, ${STAFF.length} staff ` +
      `(${STAFF.map((member) => member.email).join(', ')}). Password: the SEED_PASSWORD value.`,
  );
}

try {
  await main();
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
