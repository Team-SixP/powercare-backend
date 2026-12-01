import { jest, describe, it, expect, beforeEach } from '@jest/globals';

// Mock the Prisma client so these tests run without a database.
const queryRaw = jest.fn();
jest.unstable_mockModule('../src/config/prisma.js', () => ({ prisma: { $queryRaw: queryRaw } }));

const { default: request } = await import('supertest');
const { buildApp } = await import('../src/app.js');

const app = buildApp();

describe('GET /api/v1/health', () => {
  beforeEach(() => queryRaw.mockReset());

  it('returns 200 when the database answers', async () => {
    queryRaw.mockResolvedValue([{ '?column?': 1 }]);

    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'ok', db: 'up', commit: null });
    expect(res.headers['x-request-id']).toEqual(expect.any(String));
  });

  it('returns 503 in the standard error format when the database is down', async () => {
    queryRaw.mockRejectedValue(new Error('connection refused'));

    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      error: { code: 'DB_UNAVAILABLE', message: 'Database is unreachable' },
    });
  });
});

describe('unknown routes', () => {
  it('returns 404 NOT_FOUND', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});
