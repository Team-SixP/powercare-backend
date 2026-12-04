// auth controller: thin handlers; the refresh token only ever travels in an HttpOnly cookie.
import { env } from '../../config/env.js';
import * as authService from './auth.service.js';
import * as onboarding from './onboarding.service.js';

export const REFRESH_COOKIE = 'pc_refresh';

// Production: the frontend is on another site, so the cookie must be SameSite=None + Secure.
// Locally (localhost:5173 → localhost:4000 is the same site) Lax works over plain http.
const cookieOptions = () => ({
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
  path: '/api/v1',
});

function sendSession(res, status, { refreshToken, ...session }) {
  res.cookie(REFRESH_COOKIE, refreshToken, {
    ...cookieOptions(),
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
  res.status(status).json({ data: session });
}

export async function login(req, res) {
  sendSession(res, 200, await authService.login(req.validated.body));
}

export async function refresh(req, res) {
  sendSession(res, 200, await authService.refresh(req.cookies?.[REFRESH_COOKIE]));
}

export async function logout(req, res) {
  await authService.logout(req.cookies?.[REFRESH_COOKIE]);
  res.clearCookie(REFRESH_COOKIE, cookieOptions());
  res.status(204).end();
}

export async function verifyEmail(req, res) {
  res
    .set('Cache-Control', 'no-store')
    .json({ data: await onboarding.verifyEmail(req.validated.body) });
}

export async function setPassword(req, res) {
  sendSession(res, 200, await onboarding.setPassword(req.validated.body));
}

export async function resendCode(req, res) {
  await onboarding.resendActivationCode(req.validated.body.email);
  res.status(204).end();
}

export async function forgotPassword(req, res) {
  await onboarding.forgotPassword(req.validated.body.email);
  res.status(204).end();
}

export async function verifyResetCode(req, res) {
  res
    .set('Cache-Control', 'no-store')
    .json({ data: await onboarding.verifyResetCode(req.validated.body) });
}

export async function resetPassword(req, res) {
  sendSession(res, 200, await onboarding.resetPassword(req.validated.body));
}

export async function me(req, res) {
  res.json({ data: await authService.getCurrentUser(req.user.id) });
}
