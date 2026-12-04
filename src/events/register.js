// Subscribes each module's *.events.js handlers to the event bus. Called once by server.js
// (not by app.js, so tests only run the handlers they register themselves).
import { logger } from '../config/logger.js';
import { eventBus } from './eventBus.js';
import { registerIncidentEvents } from '../modules/incidents/incidents.events.js';
import { registerTriageEvents } from '../modules/triage/triage.events.js';
import { registerRecurrenceEvents } from '../modules/recurrence/recurrence.events.js';
import {
  registerNotificationEvents,
  registerRealtimeEvents,
} from '../modules/notifications/notifications.events.js';

/** In-flight handler runs, so shutdown can wait for them. */
const inFlight = new Set();

/**
 * Wraps a handler so a failure is logged with its name and the report it was working on,
 * and never reaches the request that emitted the event.
 * @param {string} event
 * @param {string} name
 * @param {(payload: any) => Promise<unknown>} handler
 */
function on(event, name, handler) {
  eventBus.on(event, (payload) => {
    const run = Promise.resolve()
      .then(() => handler(payload))
      .catch((err) => {
        logger.error(
          { err, handler: name, event, reportId: payload?.reportId },
          'Event handler failed',
        );
      })
      .finally(() => inFlight.delete(run));
    inFlight.add(run);
  });
}

let registered = false;

/** Wires every handler once. */
export function registerEventHandlers() {
  if (registered) return;
  registered = true;
  registerIncidentEvents(on);
  registerTriageEvents(on);
  registerRecurrenceEvents(on);
  registerNotificationEvents(on);
  registerRealtimeEvents(on);
}

/**
 * Waits for running handlers (e.g. an AI call) to finish, up to timeoutMs.
 * @param {number} timeoutMs
 */
export async function drainEventHandlers(timeoutMs) {
  // Handlers can trigger more handlers (grouping → incident notification), so loop until idle.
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
