// Loads .env (or .env.test under Jest) and validates every variable with Zod.
// If anything is missing or invalid the process exits at startup with a clear list of problems.
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const envFile = process.env.NODE_ENV === 'test' ? '.env.test' : '.env';
dotenv.config({ path: fileURLToPath(new URL(`../../${envFile}`, import.meta.url)), quiet: true });

const required = z.string().trim().min(1, 'must not be empty');
// Optional variables: an empty value (KEY=) counts as unset.
const optional = (schema) =>
  z.preprocess((raw) => (raw === '' ? undefined : raw), schema.optional());
const postgresUrl = required.regex(
  /^postgres(ql)?:\/\//,
  'must be a postgresql:// connection string',
);
const positiveInt = (fallback) => z.coerce.number().int().positive().default(fallback);

const schema = z.object({
  // Server
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: positiveInt(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGINS: required
    .transform((list) =>
      list
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.url('each origin must be a full URL, e.g. http://localhost:5173')).min(1)),
  JSON_BODY_LIMIT: z.string().default('100kb'),
  TRUST_PROXY: z.coerce.number().int().nonnegative().default(0), // proxy hops in front of the app (1 on Render)

  // Database
  DATABASE_URL: postgresUrl, // Neon pooled connection, used by the app
  DIRECT_URL: optional(postgresUrl), // Neon direct connection, used by prisma migrate; defaults to DATABASE_URL

  // Auth
  JWT_ACCESS_SECRET: z
    .string()
    .min(32, 'must be at least 32 characters')
    .refine(
      (secret) => !secret.startsWith('replace-with'),
      'is still the .env.example placeholder; generate a real secret',
    ),
  JWT_ACCESS_TTL: z
    .string()
    .regex(/^\d+[smhd]$/, 'must look like 15m, 1h or 7d')
    .default('15m'),
  REFRESH_TOKEN_TTL_DAYS: positiveInt(7),

  // Rate limits
  RATE_LIMIT_WINDOW_MS: positiveInt(15 * 60 * 1000),
  RATE_LIMIT_MAX: positiveInt(300),
  PUBLIC_RATE_LIMIT_MAX: positiveInt(20),
  AUTH_RATE_LIMIT_MAX: positiveInt(10), // failed logins per IP per window
  QR_REPORT_LIMIT_MAX: positiveInt(10), // accepted reports per QR code per window

  // Uploads (Cloudinary)
  CLOUDINARY_CLOUD_NAME: required,
  CLOUDINARY_API_KEY: required,
  CLOUDINARY_API_SECRET: required,
  UPLOAD_CONCURRENCY: positiveInt(8), // photo uploads held in memory at once (4 × 5 MB each)

  // AI triage. "cloudflare": Cloudflare Workers AI (needs CLOUDFLARE_ACCOUNT_ID and
  // CLOUDFLARE_AI_TOKEN). "http": a service that implements the triage contract at TRIAGE_URL
  // (the mock locally, needs TRIAGE_API_KEY).
  TRIAGE_PROVIDER: z.enum(['http', 'cloudflare']).default('http'),
  TRIAGE_URL: optional(z.url('must be a full URL, e.g. http://localhost:5001')),
  TRIAGE_API_KEY: optional(required),
  // Per attempt. Defaults to 10000 for cloudflare (answers take 1–4 s) and 5000 for http.
  TRIAGE_TIMEOUT_MS: optional(z.coerce.number().int().positive()),
  CLOUDFLARE_ACCOUNT_ID: optional(
    required.regex(/^[a-f0-9]{32}$/, 'must be the 32-character account id'),
  ),
  CLOUDFLARE_AI_TOKEN: optional(required),
  CLOUDFLARE_AI_MODEL: optional(required), // defaults to DEFAULT_CLOUDFLARE_AI_MODEL

  // Mock triage service (local dev only)
  MOCK_TRIAGE_PORT: positiveInt(5001),
  MOCK_TRIAGE_DELAY_MS: z.coerce.number().int().nonnegative().default(0),
  MOCK_TRIAGE_FAIL_RATE: z.coerce.number().min(0).max(1).default(0),

  // Demo data (prisma/seed.js). Required when seeding a production database.
  SEED_PASSWORD: optional(z.string().min(8, 'must be at least 8 characters')),

  // Deployment
  RENDER_GIT_COMMIT: optional(z.string().trim()), // set automatically by Render; reported by /health

  // Frontend address, used for the buttons in activation / reset emails. Optional: without it
  // the emails still go out, just without a button.
  APP_URL: optional(z.url('must be a full URL, e.g. https://powercare.vercel.app')).transform(
    (url) => url?.replace(/\/+$/, ''),
  ),

  // Email: Brevo HTTP API (Render's free plan blocks outbound SMTP ports)
  BREVO_API_KEY: required,
  MAIL_FROM: required.regex(
    /^(.+?)\s*<([^<>\s]+@[^<>\s]+)>$|^[^<>\s]+@[^<>\s]+$/,
    'must be an email or "Name <email>"',
  ),
});

const DEFAULT_CLOUDFLARE_AI_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';

/**
 * Settings the chosen triage provider needs. Checked on the raw variables, separately from the
 * schema, so these problems are listed together with every other one in a single run.
 * @returns {string[]} problem lines
 */
function triageSettingProblems(vars) {
  const isSet = (name) => typeof vars[name] === 'string' && vars[name].trim() !== '';
  const provider = isSet('TRIAGE_PROVIDER') ? vars.TRIAGE_PROVIDER.trim() : 'http';
  const neededByProvider = {
    cloudflare: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_AI_TOKEN'],
    http: ['TRIAGE_URL', 'TRIAGE_API_KEY'],
  };
  // An unknown provider is reported by the schema.
  const needed = neededByProvider[provider] ?? [];
  return needed
    .filter((name) => !isSet(name))
    .map((name) => `  - ${name}: is required when TRIAGE_PROVIDER=${provider}`);
}

const parsed = schema.safeParse(process.env);
const problems = [];
if (!parsed.success) {
  for (const issue of parsed.error.issues) {
    const name = issue.path.join('.');
    if (process.env[issue.path[0]] === undefined) {
      problems.push(`  - ${name}: missing`);
    } else {
      problems.push(`  - ${name}: ${issue.message}`);
    }
  }
}
problems.push(...triageSettingProblems(process.env));

if (problems.length > 0) {
  // The logger depends on env, so report with console.error. Values are never printed.
  console.error(
    `\nInvalid environment configuration (${envFile}):\n${problems.join('\n')}\n\n` +
      'Copy .env.example to .env and fill in the values.\n',
  );
  process.exit(1);
}

const resolved = {
  ...parsed.data,
  DIRECT_URL: parsed.data.DIRECT_URL ?? parsed.data.DATABASE_URL,
  TRIAGE_TIMEOUT_MS:
    parsed.data.TRIAGE_TIMEOUT_MS ??
    (parsed.data.TRIAGE_PROVIDER === 'cloudflare' ? 10_000 : 5_000),
  CLOUDFLARE_AI_MODEL: parsed.data.CLOUDFLARE_AI_MODEL ?? DEFAULT_CLOUDFLARE_AI_MODEL,
};
// schema.prisma reads DIRECT_URL straight from process.env, so make the default visible there too.
process.env.DIRECT_URL ??= resolved.DIRECT_URL;

/** Validated, typed environment. Import this instead of reading process.env. */
export const env = Object.freeze(resolved);
