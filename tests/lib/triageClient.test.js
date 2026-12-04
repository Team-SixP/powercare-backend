import { jest, describe, it, expect } from '@jest/globals';
import { env } from '../../src/config/env.js';
import { requestTriage, TriageError } from '../../src/lib/triageClient.js';

const input = { reportId: 'r1', description: 'Socket sparking', category: 'SOCKET' };
const answer = {
  suggestedCategory: 'SPARKS_OR_SMOKE',
  urgency: 'HIGH',
  dangerFlags: ['sparks'],
  confidence: 0.91,
  modelVersion: 'test-1',
};
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
const call = (fetchImpl) => requestTriage(input, { fetchImpl, retryDelaysMs: [0, 0] });

describe('triage client', () => {
  it('sends the contract request with the API key and returns the suggestion', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json(200, answer));

    const res = await call(fetchImpl);

    expect(res).toEqual({ result: answer, attempts: 1 });
    const [url, opts] = fetchImpl.mock.calls[0];
    expect(url).toBe(`${env.TRIAGE_URL}/triage`);
    expect(opts.headers['x-api-key']).toBe(env.TRIAGE_API_KEY);
    expect(JSON.parse(opts.body)).toEqual(input);
    expect(opts.signal).toBeInstanceOf(AbortSignal);
  });

  it('retries a 5xx and succeeds', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(json(503, {}))
      .mockResolvedValueOnce(json(200, answer));

    expect(await call(fetchImpl)).toMatchObject({ attempts: 2 });
  });

  it('gives up after 2 retries on timeouts', async () => {
    const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    const fetchImpl = jest.fn().mockRejectedValue(timeout);

    const err = await call(fetchImpl).catch((e) => e);

    expect(err).toBeInstanceOf(TriageError);
    expect(err).toMatchObject({
      attempts: 3,
      message: `Timed out after ${env.TRIAGE_TIMEOUT_MS} ms`,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('does not retry a rejected key or a malformed answer', async () => {
    const unauthorized = jest.fn().mockResolvedValue(json(401, {}));
    expect(await call(unauthorized).catch((e) => e)).toMatchObject({
      message: 'HTTP 401',
      attempts: 1,
    });

    const malformed = jest.fn().mockResolvedValue(json(200, { urgency: 'VERY_BAD' }));
    expect(await call(malformed).catch((e) => e)).toMatchObject({ attempts: 1 });
    expect(malformed).toHaveBeenCalledTimes(1);
  });

  it('never puts the API key in the error', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new TypeError('fetch failed'));
    const err = await call(fetchImpl).catch((e) => e);
    expect(err.message).not.toContain(env.TRIAGE_API_KEY);
  });
});
