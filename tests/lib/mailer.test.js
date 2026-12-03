import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { env } from '../../src/config/env.js';
import { parseSender, sendMail } from '../../src/lib/mailer.js';

describe('parseSender', () => {
  it('reads "Name <email>" and a bare email', () => {
    expect(parseSender('PowerCare NG <team@example.com>')).toEqual({
      name: 'PowerCare NG',
      email: 'team@example.com',
    });
    expect(parseSender('team@example.com')).toEqual({ email: 'team@example.com' });
  });
});

describe('sendMail', () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    globalThis.fetch = jest.fn();
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('posts to the Brevo API with the key and sender', async () => {
    fetch.mockResolvedValue({ ok: true });

    await sendMail({ to: 'a@example.com', subject: 'Hi', text: 'Body' });

    const [url, opts] = fetch.mock.calls[0];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(opts.headers['api-key']).toBe(env.BREVO_API_KEY);
    expect(JSON.parse(opts.body)).toEqual({
      sender: parseSender(env.MAIL_FROM),
      to: [{ email: 'a@example.com' }],
      subject: 'Hi',
      textContent: 'Body',
    });
  });

  it("throws with Brevo's error code when the message is refused", async () => {
    fetch.mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ code: 'unauthorized', message: 'Key not found' }),
    });

    await expect(
      sendMail({ to: 'a@example.com', subject: 'Hi', text: 'Body' }),
    ).rejects.toMatchObject({
      code: 'unauthorized',
    });
  });
});
