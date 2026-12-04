import { spawnSync } from 'node:child_process';
import { describe, it, expect } from '@jest/globals';
import { env } from '../../src/config/env.js';

/** Loads env.js in a fresh Node process with extra variables; returns its exit code and output. */
const cloudflare = {
  TRIAGE_PROVIDER: 'cloudflare',
  CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
  CLOUDFLARE_AI_TOKEN: 'test-token',
  TRIAGE_URL: '',
};

function loadEnvWith(extra) {
  const run = spawnSync(process.execPath, ['-e', "import('./src/config/env.js')"], {
    env: { ...process.env, NODE_ENV: 'test', ...extra },
    encoding: 'utf8',
  });
  return { status: run.status, output: run.stdout + run.stderr };
}

describe('env', () => {
  it('defaults DIRECT_URL to DATABASE_URL when it is not set', () => {
    // .env.test sets DATABASE_URL only.
    expect(env.DIRECT_URL).toBe(env.DATABASE_URL);
    expect(process.env.DIRECT_URL).toBe(env.DATABASE_URL);
  });

  it('requires the settings of the chosen triage provider', () => {
    const noToken = loadEnvWith({
      TRIAGE_PROVIDER: 'cloudflare',
      CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
      CLOUDFLARE_AI_TOKEN: '',
    });
    expect(noToken.status).toBe(1);
    expect(noToken.output).toMatch(
      /CLOUDFLARE_AI_TOKEN: is required when TRIAGE_PROVIDER=cloudflare/,
    );

    const httpWithoutUrl = loadEnvWith({ TRIAGE_PROVIDER: 'http', TRIAGE_URL: '' });
    expect(httpWithoutUrl.output).toMatch(/TRIAGE_URL: is required when TRIAGE_PROVIDER=http/);

    expect(loadEnvWith({ ...cloudflare, CLOUDFLARE_ACCOUNT_ID: 'my-account' }).output).toMatch(
      /CLOUDFLARE_ACCOUNT_ID: must be the 32-character account id/,
    );
  });

  it('refuses the placeholder JWT secret from .env.example', () => {
    const res = loadEnvWith({
      JWT_ACCESS_SECRET: 'replace-with-a-random-string-of-at-least-32-chars',
    });
    expect(res.status).toBe(1);
    expect(res.output).toMatch(/JWT_ACCESS_SECRET: is still the .env.example placeholder/);
  });

  it('lists a missing provider setting together with every other problem', () => {
    const res = loadEnvWith({
      TRIAGE_PROVIDER: 'cloudflare',
      CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
      CLOUDFLARE_AI_TOKEN: '',
      BREVO_API_KEY: '',
    });

    expect(res.status).toBe(1);
    expect(res.output).toMatch(/BREVO_API_KEY: must not be empty/);
    expect(res.output).toMatch(/CLOUDFLARE_AI_TOKEN: is required when TRIAGE_PROVIDER=cloudflare/);
  });

  it('uses provider defaults for the timeout and model, and treats empty values as unset', () => {
    const show =
      "import('./src/config/env.js').then(({ env }) => console.log(JSON.stringify([env.TRIAGE_TIMEOUT_MS, env.CLOUDFLARE_AI_MODEL])))";
    const read = (extra) =>
      JSON.parse(
        spawnSync(process.execPath, ['-e', show], {
          env: { ...process.env, NODE_ENV: 'test', ...extra },
          encoding: 'utf8',
        }).stdout,
      );

    const base = { ...cloudflare, TRIAGE_TIMEOUT_MS: '', CLOUDFLARE_AI_MODEL: '' };
    expect(read(base)).toEqual([10000, '@cf/meta/llama-4-scout-17b-16e-instruct']);
    expect(read({ ...base, TRIAGE_TIMEOUT_MS: '7000' })[0]).toBe(7000);
    expect(
      read({ TRIAGE_PROVIDER: 'http', TRIAGE_TIMEOUT_MS: '', CLOUDFLARE_AI_MODEL: '' }),
    ).toEqual([5000, '@cf/meta/llama-4-scout-17b-16e-instruct']);
  });
});
