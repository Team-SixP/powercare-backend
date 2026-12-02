import { describe, it, expect } from '@jest/globals';
import {
  formatIncidentRef,
  formatReportRef,
  generateTrackingCode,
  normalizeTrackingCode,
  parseReportRef,
} from '../../src/lib/references.js';

describe('references', () => {
  it('formats and parses report references', () => {
    expect(formatReportRef(123)).toBe('PCN-000123');
    expect(formatIncidentRef(45)).toBe('INC-000045');
    expect(parseReportRef('pcn-000123')).toBe(123);
    expect(parseReportRef('INC-000045')).toBeNull();
  });

  it('makes readable tracking codes without look-alike characters', () => {
    for (let i = 0; i < 200; i++) {
      expect(generateTrackingCode()).toMatch(/^[A-HJKMNP-Z2-9]{3}-[A-HJKMNP-Z2-9]{3}$/);
    }
  });

  it('accepts tracking codes typed in lower case or without the dash', () => {
    expect(normalizeTrackingCode('k7p29q')).toBe('K7P-29Q');
    expect(normalizeTrackingCode(' K7P-29Q ')).toBe('K7P-29Q');
  });
});
