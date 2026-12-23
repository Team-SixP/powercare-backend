// Shared in-process event bus. Services emit domain events (e.g. report.created);
// handlers wired in register.js react to them after the response has been sent.
import { EventEmitter } from 'node:events';
import { logger } from '../config/logger.js';

export const EVENTS = Object.freeze({
  REPORT_CREATED: 'report.created',
  INCIDENT_CREATED: 'incident.created',
  INCIDENT_UPDATED: 'incident.updated',
  TRIAGE_COMPLETED: 'triage.completed',
  RECURRENCE_ALERT: 'recurrence.alert',
  NOTIFICATION_CREATED: 'notification.created',
  ASSIGNMENT_CREATED: 'assignment.created',
  ASSIGNMENT_UPDATED: 'assignment.updated',
});

// captureRejections: a rejected async handler emits 'error' instead of crashing the process.
export const eventBus = new EventEmitter({ captureRejections: true });
eventBus.setMaxListeners(50);

eventBus.on('error', (err) => {
  logger.error({ err }, 'Event handler failed');
});

/** Tracked runs still going, so shutdown can wait for them. */
const inFlight = new Set();
/** Runs started by the emitAndWait call in progress, if any. */
let collecting = null;

/**
 * Tracks a run: shutdown waits for it, and an emitAndWait in progress collects it.
 * @param {Promise<boolean>} run resolves to whether it succeeded; must never reject
 */
export function trackRun(run) {
  inFlight.add(run);
  const done = () => inFlight.delete(run);
  run.then(done, done);
  collecting?.push(run);
}

/**
 * Emits, then waits for every handler registered through register.js (which tracks its runs).
 * Listeners added straight on eventBus are called but not waited for.
 * @param {string} event
 * @param {unknown} payload
 * @returns {Promise<boolean>} true when none of the tracked handlers failed
 */
export async function emitAndWait(event, payload) {
  const outer = collecting;
  collecting = [];
  let runs;
  try {
    eventBus.emit(event, payload);
  } finally {
    runs = collecting;
    collecting = outer;
  }
  const results = await Promise.all(runs);
  return results.every(Boolean);
}

/**
 * Waits for tracked runs (e.g. an AI call) to finish, up to timeoutMs.
 * @param {number} timeoutMs
 */
export async function drainTrackedRuns(timeoutMs) {
  // Runs can start more runs (grouping → incident notification), so loop until idle.
  const deadline = Date.now() + timeoutMs;
  while (inFlight.size > 0 && Date.now() < deadline) {
    let timer;
    await Promise.race([
      Promise.allSettled([...inFlight]),
      new Promise((resolve) => {
        timer = setTimeout(resolve, deadline - Date.now());
      }),
    ]);
    clearTimeout(timer);
  }
}
