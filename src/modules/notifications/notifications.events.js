// Notifications: react to the results of the other handlers.
import { EVENTS } from '../../events/eventBus.js';
import { isGroupable } from '../incidents/grouping.js';
import {
  notifyAiDanger,
  notifyIncidentChange,
  notifyRecurrence,
  notifyReportCreated,
} from './notifications.service.js';

/** @param {(event: string, name: string, fn: Function) => void} on */
export function registerNotificationEvents(on) {
  on(EVENTS.REPORT_CREATED, 'notify-report', (e) => notifyReportCreated(e, isGroupable));
  on(EVENTS.INCIDENT_CREATED, 'notify-incident', notifyIncidentChange);
  on(EVENTS.INCIDENT_UPDATED, 'notify-incident', notifyIncidentChange);
  on(EVENTS.RECURRENCE_ALERT, 'notify-recurrence', notifyRecurrence);
  on(EVENTS.TRIAGE_COMPLETED, 'notify-ai-danger', notifyAiDanger);
}
