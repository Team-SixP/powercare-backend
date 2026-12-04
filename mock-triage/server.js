// Fake AI triage service for local development. Implements the contract in CLAUDE.md:
// POST /triage  (x-api-key)  { reportId, description, category }
//   → { suggestedCategory, urgency, dangerFlags, confidence, modelVersion }
// MOCK_TRIAGE_DELAY_MS and MOCK_TRIAGE_FAIL_RATE simulate slow or failing AI to exercise timeouts and retries.
import { timingSafeEqual } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import express from 'express';
import { z } from 'zod';
import { env } from '../src/config/env.js';
import { logger } from '../src/config/logger.js';

const MODEL_VERSION = 'mock-triage-0.1.0';

const CATEGORIES = [
  'NO_POWER',
  'PARTIAL_POWER',
  'VOLTAGE_FLUCTUATION',
  'SOCKET',
  'LIGHTING',
  'SWITCH',
  'BREAKER_TRIPPING',
  'METER',
  'WIRING',
  'SPARKS_OR_SMOKE',
  'OTHER',
];

const DANGER_KEYWORDS = [
  ['sparks', /spark/i],
  ['smoke', /smok/i],
  ['burning smell', /burn|scorch/i],
  ['fire', /\bfire\b|flame/i],
  ['shock', /shock|electrocut/i],
  ['exposed wires', /(exposed|naked|bare|hanging)\s+(wire|cable)/i],
  ['melting', /melt/i],
];

// Order matters: in Nigeria "no light" means no power, so NO_POWER is checked before LIGHTING.
const CATEGORY_KEYWORDS = [
  ['SPARKS_OR_SMOKE', /spark|smok|burn|fire|flame/i],
  ['NO_POWER', /no (power|light|electricity|current)|blackout|outage|power (is )?(off|out|gone)/i],
  ['PARTIAL_POWER', /partial|half (of )?the (house|flat)|some (rooms|sockets)|one phase/i],
  ['VOLTAGE_FLUCTUATION', /fluctuat|flicker|low (voltage|current)|surge|dim/i],
  ['BREAKER_TRIPPING', /trip|breaker|fuse/i],
  ['METER', /meter|prepaid|token|units/i],
  ['SOCKET', /socket|outlet|plug/i],
  ['SWITCH', /switch/i],
  ['LIGHTING', /bulb|lamp|light/i],
  ['WIRING', /wire|wiring|cable/i],
];

const requestSchema = z.object({
  reportId: z.string().min(1),
  description: z.string().min(1).max(5000),
  category: z.enum(CATEGORIES),
});

const randomBetween = (min, max) => Math.round((min + Math.random() * (max - min)) * 100) / 100;

function urgencyFor(category, dangerFlags) {
  if (dangerFlags.some((flag) => ['fire', 'smoke', 'shock'].includes(flag))) return 'CRITICAL';
  if (dangerFlags.length > 0) return 'HIGH';
  if (['NO_POWER', 'VOLTAGE_FLUCTUATION', 'BREAKER_TRIPPING'].includes(category)) return 'MEDIUM';
  return 'LOW';
}

function triage({ description, category }) {
  const dangerFlags = DANGER_KEYWORDS.filter(([, pattern]) => pattern.test(description)).map(
    ([flag]) => flag,
  );
  const match = CATEGORY_KEYWORDS.find(([, pattern]) => pattern.test(description));
  const suggestedCategory = match ? match[0] : category;

  return {
    suggestedCategory,
    urgency: urgencyFor(suggestedCategory, dangerFlags),
    dangerFlags,
    confidence: match ? randomBetween(0.7, 0.95) : randomBetween(0.4, 0.65),
    modelVersion: MODEL_VERSION,
  };
}

function hasValidKey(req) {
  const given = Buffer.from(String(req.headers['x-api-key'] ?? ''));
  const expected = Buffer.from(env.TRIAGE_API_KEY ?? '');
  if (expected.length === 0) return false;
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const app = express();
app.use(express.json({ limit: '20kb' }));

app.get('/health', (_req, res) => res.json({ status: 'ok', modelVersion: MODEL_VERSION }));

app.post('/triage', async (req, res) => {
  if (!hasValidKey(req)) {
    return res
      .status(401)
      .json({ error: { code: 'UNAUTHORIZED', message: 'Invalid or missing x-api-key' } });
  }

  const parsed = requestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid triage request',
        details: parsed.error.issues,
      },
    });
  }

  if (env.MOCK_TRIAGE_DELAY_MS > 0) await sleep(env.MOCK_TRIAGE_DELAY_MS);
  if (Math.random() < env.MOCK_TRIAGE_FAIL_RATE) {
    return res
      .status(503)
      .json({ error: { code: 'MOCK_FAILURE', message: 'Simulated triage failure' } });
  }

  const result = triage(parsed.data);
  logger.info({ reportId: parsed.data.reportId, ...result }, 'mock triage');
  return res.json(result);
});

app.listen(env.MOCK_TRIAGE_PORT, () => {
  logger.info(`Mock triage service listening on http://localhost:${env.MOCK_TRIAGE_PORT}`);
});
