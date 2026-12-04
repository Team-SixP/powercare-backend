import { describe, it, expect } from '@jest/globals';
import request from 'supertest';
import { buildApp } from '../src/app.js';

const app = buildApp();
const get = (origin) =>
  request(app).get('/api/v1/public/meta').set('Host', 'api.test').set('Origin', origin);

describe('CORS', () => {
  it('allows origins on the allowlist, with credentials', async () => {
    const res = await get('http://localhost:5173');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it("allows the API's own origin, so the docs page can send requests", async () => {
    expect((await get('http://api.test')).status).toBe(200);
  });

  it('refuses other origins', async () => {
    const res = await get('https://evil.example');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CORS_NOT_ALLOWED');
    expect((await get('https://api.test.evil.example')).status).toBe(403);
  });
});
