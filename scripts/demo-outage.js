// Demo: 12 residents of Block B report "no power" at the same time through the public QR endpoint.
// Watch them become one Block B incident on the status board.
// Usage: npm run demo:outage -- [apiBaseUrl]   (default http://localhost:4000)
import { prisma } from '../src/config/prisma.js';

const apiBase = (process.argv[2] ?? 'http://localhost:4000').replace(/\/+$/, '');
const DESCRIPTIONS = [
  'No light in the whole flat since 7pm.',
  'Power just went off, the whole flat is dark.',
  'No current at all. Neighbours also complaining.',
  'Everything went off at once, no power.',
];

const units = await prisma.unit.findMany({
  where: { building: { name: 'Block B' } },
  select: { label: true, qrToken: true },
  orderBy: { label: 'asc' },
  take: 12,
});
await prisma.$disconnect();
if (units.length === 0) {
  console.error('No Block B flats found. Run npm run db:seed first.');
  process.exit(1);
}

const submissions = await Promise.all(
  units.map(async (unit, i) => {
    const form = new FormData();
    form.set('qrToken', unit.qrToken);
    form.set('category', 'NO_POWER');
    form.set('description', DESCRIPTIONS[i % DESCRIPTIONS.length]);
    const response = await fetch(`${apiBase}/api/v1/public/reports`, {
      method: 'POST',
      body: form,
    });
    const body = await response.json().catch(() => ({}));
    return {
      flat: unit.label,
      status: response.status,
      reference: body.data?.reference ?? body.error?.code,
    };
  }),
);
console.table(submissions);
const acceptedCount = submissions.filter((submission) => submission.status === 201).length;
console.log(
  `${acceptedCount}/${submissions.length} reports accepted. They should now be one Block B incident.`,
);
process.exit(acceptedCount === submissions.length ? 0 : 1);
