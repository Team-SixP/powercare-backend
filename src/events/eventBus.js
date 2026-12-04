// Shared in-process event bus. Services emit domain events (e.g. report.created);
// handlers wired in register.js react to them after the response has been sent.
import { EventEmitter } from 'node:events';
import { logger } from '../config/logger.js';

/** Event names used across modules. */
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
