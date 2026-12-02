import { describe, it, expect } from '@jest/globals';
import { requireRole } from '../../src/middleware/requireRole.js';

const run = (middleware, user) => {
  let passed = false;
  try {
    middleware({ user }, {}, () => (passed = true));
  } catch (err) {
    return err;
  }
  return passed;
};

describe('requireRole', () => {
  it('lets listed roles through', () => {
    expect(run(requireRole('MANAGER', 'ADMIN'), { id: 'u1', role: 'ADMIN' })).toBe(true);
  });

  it('blocks other roles with 403 FORBIDDEN', () => {
    const err = run(requireRole('MANAGER'), { id: 'u1', role: 'TECHNICIAN' });
    expect(err).toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });

  it('blocks when no user is set', () => {
    expect(run(requireRole('ADMIN'), undefined)).toMatchObject({ status: 403 });
  });
});
