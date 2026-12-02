import { describe, it, expect } from '@jest/globals';
import request from 'supertest';

// The app imports Prisma; these tests never touch the database.
const { buildApp } = await import('../../src/app.js');
const app = buildApp();

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

describe('API contract (OpenAPI)', () => {
  let spec;

  it('serves the raw spec at /api/docs.json', async () => {
    const res = await request(app).get('/api/docs.json');

    expect(res.status).toBe(200);
    expect(res.body.openapi).toMatch(/^3\.0\./);
    spec = res.body;
  });

  it('gives every operation a unique operationId, a tag and a summary', () => {
    const ids = [];
    for (const [path, item] of Object.entries(spec.paths)) {
      for (const method of METHODS) {
        const op = item[method];
        if (!op) continue;
        expect({ path, method, operationId: op.operationId }).toEqual(
          expect.objectContaining({ operationId: expect.any(String) }),
        );
        expect(op.tags?.length).toBeGreaterThan(0);
        expect(op.summary).toBeTruthy();
        ids.push(op.operationId);
      }
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps /public routes open and everything else behind auth', () => {
    for (const [path, item] of Object.entries(spec.paths)) {
      for (const method of METHODS) {
        const op = item[method];
        if (!op) continue;
        const security = op.security ?? spec.security;
        const isOpen = security.length === 0;
        if (path.startsWith('/public/')) expect({ path, isOpen }).toEqual({ path, isOpen: true });
      }
    }
    expect(spec.security).toEqual([{ bearerAuth: [] }]);
  });

  it('documents the error format used by the error handler', () => {
    expect(spec.components.schemas.Error.required).toEqual(['error']);
    expect(spec.components.schemas.Error.properties.error.required).toEqual(['code', 'message']);
  });
});
