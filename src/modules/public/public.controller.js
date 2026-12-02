// public controller: thin handlers for the no-login QR endpoints.
import * as publicService from './public.service.js';

export function getMeta(_req, res) {
  res.set('Cache-Control', 'public, max-age=300').json({ data: publicService.getMeta() });
}

export async function resolveQrCode(req, res) {
  res.json({ data: await publicService.resolveQrCode(req.validated.params.qrToken) });
}

export async function createReport(req, res) {
  const receipt = await publicService.createReport(req.validated.body, req.files);
  // The tracking code is in this response only: never cache it.
  res.set('Cache-Control', 'no-store').status(201).json({ data: receipt });
}

export async function trackReport(req, res) {
  res
    .set('Cache-Control', 'no-store')
    .json({ data: await publicService.trackReport(req.validated.body) });
}
