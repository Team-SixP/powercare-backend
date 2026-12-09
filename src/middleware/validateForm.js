import { z } from 'zod';
import DOMPurify from 'isomorphic-dompurify';

// 1. Zod schema validation: Enforces strict field types, valid categories, and length limits
const reportSchema = z.object({
  qrToken: z.string().min(20).max(500),
  faultCategory: z.enum(['power_outage', 'sparks_smoke', 'socket_switch', 'lighting', 'other']),
  description: z.string().min(5).max(1000),
  turnstileToken: z.string().min(10),
});

// 2. verifyTurnstile: Verifies the Cloudflare CAPTCHA token to block bots
export async function verifyTurnstile(req, res, next) {
  try {
    const token = req.body.turnstileToken;
    if (!token) {
      return res.status(400).json({ error: 'CAPTCHA verification required.' });
    }

    const formData = new URLSearchParams();
    formData.append('secret', process.env.CF_TURNSTILE_SECRET_KEY);
    formData.append('response', token);
    formData.append('remoteip', req.headers['cf-connecting-ip'] || req.ip);

    const response = await fetch('https://cloudflare.com', {
      method: 'POST',
      body: formData,
    });
    const outcome = await response.json();

    if (!outcome.success) {
      return res.status(403).json({ error: 'Bot verification failed.' });
    }
    next();
  } catch {
    return res.status(500).json({ error: 'Security verification error.' });
  }
}

// 3. DOMPurify XSS-stripping: Validates inputs with Zod and strips all HTML/script tags
export function validateAndSanitizeForm(req, res, next) {
  const parsed = reportSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid form input.', details: parsed.error.issues });
  }

  req.cleanBody = {
    ...parsed.data,
    description: DOMPurify.sanitize(parsed.data.description, { ALLOWED_TAGS: [] }).trim(),
  };
  next();
}
