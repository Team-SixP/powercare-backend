// Calls the AI triage provider (contract in CLAUDE.md) with a timeout and retries:
// "cloudflare" (Workers AI hosted model, see llmTriage.js) or "http" (a contract service at
// TRIAGE_URL, e.g. the local mock).
// The caller decides what to do on failure; a report never fails because the AI failed.
import { setTimeout as sleep } from 'node:timers/promises';
import { env } from '../config/env.js';
import { buildChatRequest, chatUrl, parseChatAnswer } from './llmTriage.js';
import { toTriageAnswer } from './triageContract.js';

export const TRIAGE_RETRIES = 2;
const RETRY_DELAYS_MS = [500, 1500];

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

/** URL, headers and body for one attempt, per provider. */
function buildCall(input, provider) {
  if (provider === 'cloudflare') {
    return {
      url: chatUrl(),
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${env.CLOUDFLARE_AI_TOKEN}`,
      },
      // Only what the model needs: no report id, names or phone numbers.
      body: buildChatRequest({ description: input.description, category: input.category }),
    };
  }
  return {
    url: `${env.TRIAGE_URL.replace(/\/+$/, '')}/triage`,
    headers: { 'content-type': 'application/json', 'x-api-key': env.TRIAGE_API_KEY },
    body: input,
  };
}

// Both providers end in the same contract check (triageContract.js).
const toContract = (body, provider) =>
  provider === 'cloudflare' ? parseChatAnswer(body) : toTriageAnswer(body);

async function attemptOnce(input, fetchImpl, provider) {
  const { url, headers, body } = buildCall(input, provider);
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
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
  const answer = toContract(await res.json().catch(() => null), provider);
  // Not retried: the same request (temperature 0) would most likely get the same answer.
  if (!answer) {
    throw new TriageError('Invalid response from the triage service', { retryable: false });
  }
  return answer;
}

/**
 * Asks the AI triage service for a suggestion: TRIAGE_TIMEOUT_MS per attempt, up to
 * TRIAGE_RETRIES retries on timeouts, network errors and 5xx/429.
 * @param {{ reportId: string, description: string, category: string }} input
 * @param {{ fetchImpl?: typeof fetch, retryDelaysMs?: number[], provider?: 'http'|'cloudflare' }} [opts]
 *   for tests
 * @returns {Promise<{ result: { suggestedCategory: string, urgency: string, dangerFlags: string[],
 *   confidence: number, modelVersion: string }, attempts: number }>}
 * @throws {TriageError} with attempts set
 */
export async function requestTriage(
  input,
  { fetchImpl = fetch, retryDelaysMs = RETRY_DELAYS_MS, provider = env.TRIAGE_PROVIDER } = {},
) {
  for (let attempt = 1; ; attempt++) {
    try {
      return { result: await attemptOnce(input, fetchImpl, provider), attempts: attempt };
    } catch (err) {
      err.attempts = attempt;
      if (!err.retryable || attempt > TRIAGE_RETRIES) throw err;
      await sleep(retryDelaysMs[attempt - 1] ?? retryDelaysMs.at(-1) ?? 0);
    }
  }
}
