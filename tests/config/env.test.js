import { spawnSync } from 'node:child_process';
import { describe, it, expect } from '@jest/globals';
import { env } from '../../src/config/env.js';

/** Loads env.js in a fresh Node process with extra variables; returns its exit code and output. */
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

    // Cloudflare doesn't need the contract service settings.
    const cloudflare = {
      TRIAGE_PROVIDER: 'cloudflare',
      CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
      CLOUDFLARE_AI_TOKEN: 'test-token',
      TRIAGE_URL: '',
    };
    expect(loadEnvWith(cloudflare).status).toBe(0);
    expect(loadEnvWith({ ...cloudflare, CLOUDFLARE_ACCOUNT_ID: 'my-account' }).output).toMatch(
      /CLOUDFLARE_ACCOUNT_ID: must be the 32-character account id/,
    );

    const httpWithoutUrl = loadEnvWith({ TRIAGE_PROVIDER: 'http', TRIAGE_URL: '' });
    expect(httpWithoutUrl.output).toMatch(/TRIAGE_URL: is required when TRIAGE_PROVIDER=http/);
  });
});
