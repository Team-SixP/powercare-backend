import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import bcrypt from 'bcryptjs';

const prisma = {
  unit: { findUnique: jest.fn() },
  building: { findUnique: jest.fn() },
  report: { create: jest.fn(), findUnique: jest.fn() },
  reportPhoto: { createMany: jest.fn() },
};
const uploadImage = jest.fn();
jest.unstable_mockModule('../../../src/config/prisma.js', () => ({ prisma }));
jest.unstable_mockModule('../../../src/lib/cloudinary.js', () => ({
  uploadImage,
  deleteImage: jest.fn(),
}));

const { default: request } = await import('supertest');
const { buildApp } = await import('../../../src/app.js');
const { EVENTS, eventBus } = await import('../../../src/events/eventBus.js');

const app = buildApp();

const IDS = {
  estate: '3f6c2a10-8b1e-4c2d-9a7e-1b2c3d4e5f60',
  building: '7a1d4c22-5e3f-4b6a-8c9d-0e1f2a3b4c5d',
  unit: 'c2e8f1a4-6b3d-4e5f-9a1b-2c3d4e5f6a7b',
  report: '9b4e2c18-3a5f-4d6e-8b7c-1a2b3c4d5e6f',
};
const estate = { id: IDS.estate, name: 'Sunrise Estate' };
const building = { id: IDS.building, estateId: IDS.estate, name: 'Block B', estate };
const unit = { id: IDS.unit, buildingId: IDS.building, label: '4B', building };

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100)]);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(100),
]);

const savedReport = (data) => ({
  id: IDS.report,
  number: 123,
  status: 'REPORTED',
  createdAt: new Date('2026-12-02T19:04:11Z'),
  ...data,
});

beforeEach(() => {
  jest.clearAllMocks();
  eventBus.removeAllListeners(EVENTS.REPORT_CREATED);
  prisma.unit.findUnique.mockResolvedValue(null);
  prisma.building.findUnique.mockResolvedValue(null);
  prisma.report.create.mockImplementation(({ data }) => Promise.resolve(savedReport(data)));
  prisma.reportPhoto.createMany.mockResolvedValue({ count: 0 });
  uploadImage.mockImplementation((_buf, name) =>
    Promise.resolve({ url: `https://res.cloudinary.com/x/${name}.jpg`, publicId: name }),
  );
});

const submit = (fields, files = []) => {
  const req = request(app).post('/api/v1/public/reports');
  for (const [k, v] of Object.entries(fields)) req.field(k, v);
  files.forEach(([buf, name, type]) =>
    req.attach('photos', buf, { filename: name, contentType: type }),
  );
  return req;
};
const valid = {
  qrToken: 'q7Hk2mPx9TzR4wLb',
  category: 'NO_POWER',
  description: 'No light in the whole flat since 7pm.',
};

describe('GET /api/v1/public/meta', () => {
  it('returns choice lists and upload limits without login', async () => {
    const res = await request(app).get('/api/v1/public/meta');

    expect(res.status).toBe(200);
    expect(res.body.data.faultCategories).toContainEqual({
      value: 'NO_POWER',
      label: 'No power',
      isOutage: true,
    });
    expect(res.body.data.uploads).toEqual({
      maxPhotos: 4,
      maxPhotoBytes: 5242880,
      allowedTypes: ['image/jpeg', 'image/png', 'image/webp'],
    });
  });
});

describe('GET /api/v1/public/qr/:qrToken', () => {
  it('resolves a flat QR code without exposing IDs', async () => {
    prisma.unit.findUnique.mockResolvedValue(unit);

    const res = await request(app).get('/api/v1/public/qr/q7Hk2mPx9TzR4wLb');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      kind: 'UNIT',
      estateName: 'Sunrise Estate',
      buildingName: 'Block B',
      unitLabel: '4B',
    });
  });

  it('resolves a building (common-area) QR code', async () => {
    prisma.building.findUnique.mockResolvedValue(building);

    const res = await request(app).get('/api/v1/public/qr/b3Rt8vQw1ZxK6nMa');

    expect(res.body.data).toMatchObject({ kind: 'BUILDING', unitLabel: null });
  });

  it('returns QR_NOT_FOUND for an unknown code', async () => {
    const res = await request(app).get('/api/v1/public/qr/unknownCode123');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('QR_NOT_FOUND');
  });

  it('rejects malformed codes before touching the database', async () => {
    const res = await request(app).get('/api/v1/public/qr/bad!');

    expect(res.status).toBe(400);
    expect(prisma.unit.findUnique).not.toHaveBeenCalled();
  });
});

describe('POST /api/v1/public/reports', () => {
  it('saves the report, hashes the tracking code and emits report.created', async () => {
    prisma.unit.findUnique.mockResolvedValue(unit);
    const emitted = [];
    eventBus.on(EVENTS.REPORT_CREATED, (e) => emitted.push(e));

    const res = await submit({ ...valid, reporterName: 'Tunde', reporterPhone: '0803 123 4567' });

    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.data).toMatchObject({
      reference: 'PCN-000123',
      trackingCode: expect.stringMatching(/^[A-Z2-9]{3}-[A-Z2-9]{3}$/),
      status: 'REPORTED',
      isPotentiallyDangerous: false,
      safetyAdvice: [],
      photoCount: 0,
    });

    const { data } = prisma.report.create.mock.calls[0][0];
    expect(data).toMatchObject({
      estateId: IDS.estate,
      buildingId: IDS.building,
      unitId: IDS.unit,
      channel: 'QR',
      reporterPhone: '+2348031234567',
      statusHistory: { create: { fromStatus: null, toStatus: 'REPORTED' } },
      triage: { create: { status: 'PENDING' } },
    });
    // Only the hash is stored, and it matches the code the resident got.
    expect(data.trackingCodeHash).not.toContain(res.body.data.trackingCode);
    expect(await bcrypt.compare(res.body.data.trackingCode, data.trackingCodeHash)).toBe(true);

    expect(emitted).toEqual([expect.objectContaining({ reportId: IDS.report, unitId: IDS.unit })]);
  });

  it('files a common-area report against the building', async () => {
    prisma.building.findUnique.mockResolvedValue(building);

    const res = await submit({ ...valid, qrToken: 'b3Rt8vQw1ZxK6nMa' });

    expect(res.status).toBe(201);
    expect(prisma.report.create.mock.calls[0][0].data).toMatchObject({ unitId: null });
  });

  it('flags danger instantly and returns safety advice', async () => {
    prisma.unit.findUnique.mockResolvedValue(unit);

    const res = await submit({
      ...valid,
      category: 'SOCKET',
      description: 'Socket is sparking and there is a burning smell',
    });

    expect(res.body.data.isPotentiallyDangerous).toBe(true);
    expect(res.body.data.safetyAdvice.length).toBeGreaterThan(0);
    expect(prisma.report.create.mock.calls[0][0].data).toMatchObject({
      isPotentiallyDangerous: true,
      keywordFlags: ['sparks', 'burning smell'],
    });
  });

  it('uploads photos and stores them', async () => {
    prisma.unit.findUnique.mockResolvedValue(unit);

    const res = await submit(valid, [
      [JPEG, 'a.jpg', 'image/jpeg'],
      [PNG, 'b.png', 'image/png'],
    ]);

    expect(res.status).toBe(201);
    expect(res.body.data.photoCount).toBe(2);
    expect(uploadImage).toHaveBeenCalledWith(expect.any(Buffer), 'pcn-000123-1');
    expect(prisma.reportPhoto.createMany.mock.calls[0][0].data).toHaveLength(2);
  });

  it('still saves the report when a photo upload fails', async () => {
    prisma.unit.findUnique.mockResolvedValue(unit);
    uploadImage.mockRejectedValueOnce(new Error('Cloudinary down'));

    const res = await submit(valid, [
      [JPEG, 'a.jpg', 'image/jpeg'],
      [JPEG, 'b.jpg', 'image/jpeg'],
    ]);

    expect(res.status).toBe(201);
    expect(res.body.data.photoCount).toBe(1);
  });

  it('rejects more than 4 photos', async () => {
    const res = await submit(
      valid,
      Array.from({ length: 5 }, (_, i) => [JPEG, `${i}.jpg`, 'image/jpeg']),
    );

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('TOO_MANY_PHOTOS');
    expect(prisma.report.create).not.toHaveBeenCalled();
  });

  it('rejects photos over 5 MB', async () => {
    const big = Buffer.concat([JPEG, Buffer.alloc(5 * 1024 * 1024)]);

    const res = await submit(valid, [[big, 'big.jpg', 'image/jpeg']]);

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('FILE_TOO_LARGE');
  });

  it('rejects non-image types', async () => {
    const res = await submit(valid, [[Buffer.from('%PDF-1.7'), 'a.pdf', 'application/pdf']]);

    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
  });

  it('rejects a file that claims to be an image but is not', async () => {
    const res = await submit(valid, [
      [Buffer.from('<script>alert(1)</script>'), 'x.jpg', 'image/jpeg'],
    ]);

    expect(res.status).toBe(415);
    expect(prisma.report.create).not.toHaveBeenCalled();
  });

  it('validates the fields', async () => {
    const res = await submit({
      ...valid,
      category: 'NOPE',
      description: 'short',
      reporterPhone: '12345',
    });

    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d) => d.path).sort()).toEqual([
      'category',
      'description',
      'reporterPhone',
    ]);
  });

  it('treats empty optional fields as not given', async () => {
    prisma.unit.findUnique.mockResolvedValue(unit);

    const res = await submit({ ...valid, reporterName: '', reporterPhone: '' });

    expect(res.status).toBe(201);
    expect(prisma.report.create.mock.calls[0][0].data).toMatchObject({
      reporterName: null,
      reporterPhone: null,
    });
  });

  it('returns QR_NOT_FOUND for an unknown QR code', async () => {
    const res = await submit(valid);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('QR_NOT_FOUND');
  });
});

describe('POST /api/v1/public/reports/track', () => {
  const stored = async (overrides = {}) => ({
    number: 123,
    category: 'NO_POWER',
    status: 'ASSIGNED',
    isPotentiallyDangerous: false,
    trackingCodeHash: await bcrypt.hash('K7P-29Q', 4),
    building: { name: 'Block B' },
    unit: { label: '4B' },
    incident: { number: 45, title: 'Power outage — Block B', status: 'ASSIGNED', reportCount: 12 },
    statusHistory: [
      { toStatus: 'REPORTED', createdAt: new Date('2026-12-02T19:04:11Z') },
      { toStatus: 'ASSIGNED', createdAt: new Date('2026-12-02T19:20:40Z') },
    ],
    createdAt: new Date('2026-12-02T19:04:11Z'),
    resolvedAt: null,
    ...overrides,
  });

  it('returns progress for the right reference and code (any case, dash optional)', async () => {
    prisma.report.findUnique.mockResolvedValue(await stored());

    const res = await request(app)
      .post('/api/v1/public/reports/track')
      .send({ reference: 'pcn-000123', trackingCode: 'k7p29q' });

    expect(res.status).toBe(200);
    expect(prisma.report.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { number: 123 } }),
    );
    expect(res.body.data).toMatchObject({
      reference: 'PCN-000123',
      status: 'ASSIGNED',
      unitLabel: '4B',
      incident: { reference: 'INC-000045', reportCount: 12 },
      history: [{ status: 'REPORTED' }, { status: 'ASSIGNED' }],
    });
    // Nothing private leaks to the resident.
    expect(JSON.stringify(res.body)).not.toMatch(/trackingCodeHash|reporterPhone|technician/);
  });

  it('gives the same 404 for a wrong code and an unknown reference', async () => {
    prisma.report.findUnique.mockResolvedValueOnce(await stored()).mockResolvedValueOnce(null);

    const wrongCode = await request(app)
      .post('/api/v1/public/reports/track')
      .send({ reference: 'PCN-000123', trackingCode: 'AAA-AAA' });
    const unknown = await request(app)
      .post('/api/v1/public/reports/track')
      .send({ reference: 'PCN-999999', trackingCode: 'K7P-29Q' });

    expect(wrongCode.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(wrongCode.body).toEqual(unknown.body);
    expect(unknown.body.error.code).toBe('TRACKING_NOT_FOUND');
  });

  it('validates the reference format', async () => {
    const res = await request(app)
      .post('/api/v1/public/reports/track')
      .send({ reference: '123', trackingCode: 'K7P-29Q' });

    expect(res.status).toBe(400);
  });
});
