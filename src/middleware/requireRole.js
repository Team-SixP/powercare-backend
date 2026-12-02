// requireRole(...roles): lets only the listed roles through (403 otherwise). Use after authenticate.
// Estate-level access (EstateStaff) is checked in the services, not here.
import { AppError } from '../lib/AppError.js';

/** @param {...('RESIDENT'|'MANAGER'|'TECHNICIAN'|'ADMIN')} roles */
export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this resource');
    }
    next();
  };
}
