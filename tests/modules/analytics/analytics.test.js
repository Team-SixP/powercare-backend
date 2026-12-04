import { describe, it, expect } from '@jest/globals';

const { daysBetween, lagosDate } =
  await import('../../../src/modules/analytics/analytics.service.js');

describe('analytics days (Lagos time)', () => {
  it('counts 23:30 UTC as the next day in Lagos', () => {
    expect(lagosDate(new Date('2026-12-01T22:59:00Z'))).toBe('2026-12-01');
    expect(lagosDate(new Date('2026-12-01T23:30:00Z'))).toBe('2026-12-02');
  });

  it('lists every day of the period, including the ends', () => {
    expect(daysBetween(new Date('2026-11-29T10:00:00Z'), new Date('2026-12-02T08:00:00Z'))).toEqual(
      ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02'],
    );
    expect(daysBetween(new Date('2026-12-02T01:00:00Z'), new Date('2026-12-02T02:00:00Z'))).toEqual(
      ['2026-12-02'],
    );
  });
});
