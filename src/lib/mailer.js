// Mailer: sends through Brevo's HTTP API (HTTPS, port 443). Render's free plan blocks the
// SMTP ports, so SMTP is not used. Message bodies are never logged: they can hold codes.
import { env } from '../config/env.js';

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 10_000;

/**
 * Splits MAIL_FROM ("PowerCare NG <team@example.com>" or "team@example.com").
 * @param {string} from
 * @returns {{ name?: string, email: string }}
 */
export function parseSender(from) {
  const match = /^(.+?)\s*<([^<>\s]+)>$/.exec(from.trim());
  if (!match) return { email: from.trim() };
  return { name: match[1].replace(/^"|"$/g, ''), email: match[2] };
}

const sender = parseSender(env.MAIL_FROM);

/**
 * Sends one email.
 * @param {{ to: string, subject: string, text: string, html?: string }} message
 * @throws {Error} when Brevo refuses the message or does not answer in time
 */
export async function sendMail({ to, subject, text, html }) {
  const payload = {
    sender,
    to: [{ email: to }],
    subject,
    textContent: text,
  };
  if (html) payload.htmlContent = html;

  const res = await fetch(BREVO_URL, {
    method: 'POST',
    headers: {
      'api-key': env.BREVO_API_KEY,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    // Brevo's error body has a code and a message, never our content.
    const detail = await res.json().catch(() => ({}));
    const err = new Error(`Brevo answered ${res.status}: ${detail.message ?? 'no details'}`);
    err.code = detail.code ?? `HTTP_${res.status}`;
    throw err;
  }
}
