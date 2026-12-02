// authenticate: requires "Authorization: Bearer <accessToken>" and sets req.user = { id, role }.
import { AppError } from '../lib/AppError.js';
import { verifyAccessToken } from '../lib/tokens.js';

export function authenticate(req, _res, next) {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  req.user = verifyAccessToken(token);
  next();
}
