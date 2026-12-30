import crypto from 'crypto';

const QR_SECRET = process.env.QR_SIGNING_SECRET;

// 1. generateQrToken: Creates a tamper-proof token for a property/building/unit QR code
export function generateQrToken({ propertyId, buildingId, unitId = null }) {
  const payload = JSON.stringify({ p: propertyId, b: buildingId, u: unitId });
  const encodedPayload = Buffer.from(payload).toString('base64url');

  const signature = crypto
    .createHmac('sha256', QR_SECRET)
    .update(encodedPayload)
    .digest('base64url');

  return `${encodedPayload}.${signature}`;
}

// 2. verifyQrTokenMiddleware: Checks the QR signature on incoming form submissions
export function verifyQrTokenMiddleware(req, res, next) {
  const token = req.body?.qrToken || req.query?.t;
  if (!token || !token.includes('.')) {
    return res.status(400).json({ error: 'Invalid or missing QR code token.' });
  }

  const [encodedPayload, providedSignature] = token.split('.');
  const expectedSignature = crypto
    .createHmac('sha256', QR_SECRET)
    .update(encodedPayload)
    .digest('base64url');

  const sigBuffer = Buffer.from(providedSignature);
  const expectedBuffer = Buffer.from(expectedSignature);

  if (sigBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(sigBuffer, expectedBuffer)) {
    return res.status(403).json({ error: 'Tampered or unauthorized QR code.' });
  }

  try {
    const decoded = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    req.qrLocation = {
      propertyId: decoded.p,
      buildingId: decoded.b,
      unitId: decoded.u,
    };
    next();
  } catch {
    return res.status(400).json({ error: 'Malformed QR payload.' });
  }
}
