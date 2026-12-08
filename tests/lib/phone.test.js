import { describe, it, expect } from '@jest/globals';
import { normalizePhone, phoneField } from '../../src/lib/phone.js';

describe('normalizePhone', () => {
  it.each([
    '08031234567',
    '+2348031234567',
    '2348031234567',
    '0803 123 4567',
    '(0803) 123-4567',
    '+234 803 123 4567',
  ])('stores %s as +2348031234567', (input) => {
    expect(normalizePhone(input)).toBe('+2348031234567');
  });

  it.each(['07012345678', '09087654321', '08112345678'])('accepts mobile prefix %s', (input) => {
    expect(normalizePhone(input)).toMatch(/^\+234\d{10}$/);
  });

  it.each([
    '8031234567', // no leading 0 or 234
    '0803123456', // too short
    '080312345678', // too long
    '01234567890', // landline
    '+447911123456', // not Nigerian
    'manager@powercare.test',
    '',
  ])('rejects %s', (input) => {
    expect(normalizePhone(input)).toBeNull();
  });
});

describe('phoneField', () => {
  it('normalises valid numbers and explains invalid ones', () => {
    expect(phoneField.parse('0803-123-4567')).toBe('+2348031234567');
    const result = phoneField.safeParse('12345');
    expect(result.success).toBe(false);
    expect(result.error.issues[0].message).toMatch(/Nigerian mobile number/);
  });
});
