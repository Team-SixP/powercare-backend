import { describe, it, expect } from '@jest/globals';
import { env } from '../../src/config/env.js';

describe('env', () => {
  it('defaults DIRECT_URL to DATABASE_URL when it is not set', () => {
    // .env.test sets DATABASE_URL only.
    expect(env.DIRECT_URL).toBe(env.DATABASE_URL);
    expect(process.env.DIRECT_URL).toBe(env.DATABASE_URL);
  });
});
