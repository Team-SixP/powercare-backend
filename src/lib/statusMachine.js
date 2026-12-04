// Work status rules: REPORTED → ASSIGNED → IN_PROGRESS → RESOLVED, one step at a time.
import { AppError } from './AppError.js';

const NEXT = Object.freeze({
  REPORTED: 'ASSIGNED',
  ASSIGNED: 'IN_PROGRESS',
  IN_PROGRESS: 'RESOLVED',
});

/** @param {string} from @param {string} to */
export const canMove = (from, to) => NEXT[from] === to;

/**
 * @param {string} from
 * @param {string} to
 * @throws {AppError} 409 INVALID_STATUS_TRANSITION
 */
export function assertTransition(from, to) {
  if (!canMove(from, to)) {
    throw new AppError(409, 'INVALID_STATUS_TRANSITION', `Cannot move from ${from} to ${to}`);
  }
}
