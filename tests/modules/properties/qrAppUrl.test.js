import { describe, it, expect } from '@jest/globals';

const { qrAppUrl, reportUrlFor } =
  await import('../../../src/modules/properties/properties.service.js');

const allowed = ['http://localhost:5174', 'https://powercare.vercel.app'];

describe('qrAppUrl', () => {
  it('uses the frontend that asked when it is allowed', () => {
    expect(qrAppUrl('http://localhost:5174', allowed, 'https://powercare.vercel.app')).toBe(
      'http://localhost:5174',
    );
  });

  it('falls back to APP_URL for unknown origins or none', () => {
    expect(qrAppUrl('https://evil.example', allowed, 'https://powercare.vercel.app')).toBe(
      'https://powercare.vercel.app',
    );
    expect(qrAppUrl(undefined, allowed, 'https://powercare.vercel.app')).toBe(
      'https://powercare.vercel.app',
    );
  });

  it('gives null when there is nothing to link to', () => {
    expect(qrAppUrl('https://evil.example', allowed, null)).toBeNull();
  });

  it('builds the report link from it', () => {
    expect(reportUrlFor('abc123XYZ', qrAppUrl('http://localhost:5174', allowed))).toBe(
      'http://localhost:5174/report/abc123XYZ',
    );
  });
});
