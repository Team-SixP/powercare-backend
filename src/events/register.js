// Subscribes each module's *.events.js handlers to the event bus. Called once by server.js
// (not by app.js, so tests only run the handlers they register themselves).
import { logger } from '../config/logger.js';
import { drainTrackedRuns, eventBus, trackRun } from './eventBus.js';
import { registerIncidentEvents } from '../modules/incidents/incidents.events.js';
import { registerTriageEvents } from '../modules/triage/triage.events.js';
import { registerRecurrenceEvents } from '../modules/recurrence/recurrence.events.js';
import {
  registerNotificationEvents,
  registerRealtimeEvents,
} from '../modules/notifications/notifications.events.js';

/**
 * Wraps a handler so a failure is logged with its name and the report it was working on,
 * and never reaches the request that emitted the event. Each run is tracked (see trackRun),
 * so shutdown and emitAndWait can wait for it and see whether it failed.
 * @param {string} event
 * @param {string} name
 * @param {(payload: any) => Promise<unknown>} handler
 */
function on(event, name, handler) {
  eventBus.on(event, (payload) => {
    const run = Promise.resolve()
      .then(() => handler(payload))
      .then(
        () => true,
        (err) => {
          logger.error(
            { err, handler: name, event, reportId: payload?.reportId },
            'Event handler failed',
          );
          return false;
        },
      );
    trackRun(run);
  });
}

let registered = false;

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
 * Waits for running handlers (e.g. an AI call) and report follow-ups to finish, up to timeoutMs.
 * @param {number} timeoutMs
 */
export const drainEventHandlers = (timeoutMs) => drainTrackedRuns(timeoutMs);
