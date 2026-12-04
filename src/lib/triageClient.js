// Calls the AI triage service (contract in CLAUDE.md) with a timeout and retries.
// The caller decides what to do on failure; a report never fails because the AI failed.
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { env } from '../config/env.js';
import { FAULT_CATEGORIES, SEVERITIES, values } from './choices.js';

export const TRIAGE_RETRIES = 2;
const RETRY_DELAYS_MS = [500, 1500];

const responseSchema = z.object({
  suggestedCategory: z.enum(values(FAULT_CATEGORIES)),
  urgency: z.enum(values(SEVERITIES)),
  dangerFlags: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  confidence: z.number().min(0).max(1),
  modelVersion: z.string().trim().min(1).max(100),
});

export class TriageError extends Error {
  /**
   * @param {string} message short, safe to store (never contains the API key)
   * @param {{ retryable: boolean, attempts?: number }} opts
   */
  constructor(message, { retryable, attempts = 1 }) {
    super(message);
    this.name = 'TriageError';
    this.retryable = retryable;
    this.attempts = attempts;
  }
}

async function attemptOnce(input, fetchImpl) {
  let res;
  try {
    res = await fetchImpl(`${env.TRIAGE_URL.replace(/\/+$/, '')}/triage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': env.TRIAGE_API_KEY },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(env.TRIAGE_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    const message = timedOut
      ? `Timed out after ${env.TRIAGE_TIMEOUT_MS} ms`
      : `Network error: ${err?.cause?.code ?? err?.message ?? 'unknown'}`;
    throw new TriageError(message, { retryable: true });
  }
  if (!res.ok) {
    // 5xx and 429 are worth retrying; other 4xx mean our request or key is wrong.
    throw new TriageError(`HTTP ${res.status}`, {
      retryable: res.status >= 500 || res.status === 429,
    });
  }
  const body = await res.json().catch(() => null);
  const parsed = responseSchema.safeParse(body);
  if (!parsed.success)
    throw new TriageError('Invalid response from the triage service', { retryable: false });
  return parsed.data;
}

/**
 * Asks the AI triage service for a suggestion: TRIAGE_TIMEOUT_MS per attempt, up to
 * TRIAGE_RETRIES retries on timeouts, network errors and 5xx/429.
 * @param {{ reportId: string, description: string, category: string }} input
 * @param {{ fetchImpl?: typeof fetch, retryDelaysMs?: number[] }} [opts] for tests
 * @returns {Promise<{ result: { suggestedCategory: string, urgency: string, dangerFlags: string[],
 *   confidence: number, modelVersion: string }, attempts: number }>}
 * @throws {TriageError} with attempts set
 */
export async function requestTriage(
  input,
  { fetchImpl = fetch, retryDelaysMs = RETRY_DELAYS_MS } = {},
) {
  for (let attempt = 1; ; attempt++) {
    try {
      return { result: await attemptOnce(input, fetchImpl), attempts: attempt };
    } catch (err) {
      err.attempts = attempt;
      if (!err.retryable || attempt > TRIAGE_RETRIES) throw err;
      await sleep(retryDelaysMs[attempt - 1] ?? retryDelaysMs.at(-1) ?? 0);
    }
  }
}
