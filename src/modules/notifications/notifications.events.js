// Notifications: react to the results of the other handlers.
import { EVENTS } from '../../events/eventBus.js';
import { isGroupable } from '../incidents/grouping.js';
import { getAssignmentForEvent } from '../assignments/assignments.service.js';
import { getIncidentSummary } from '../incidents/incidents.service.js';
import { getRecurrenceAlert } from '../recurrence/recurrence.service.js';
import { getReportSummary } from '../reports/reports.service.js';
import { publish, streamCount } from './realtime.js';
import {
  toNotificationResponse,
  notifyAiDanger,
  notifyJobChange,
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
  on(EVENTS.ASSIGNMENT_CREATED, 'notify-job', notifyJobChange);
  on(EVENTS.ASSIGNMENT_UPDATED, 'notify-job', notifyJobChange);
}

const MANAGERS = ['MANAGER', 'ADMIN'];

/** @param {(event: string, name: string, fn: Function) => void} on */
export function registerRealtimeEvents(on) {
  on(
    EVENTS.REPORT_CREATED,
    'live-report',
    async ({ reportId, estateId, isPotentiallyDangerous }) => {
      if (streamCount() === 0) return;
      const report = await getReportSummary(reportId);
      if (!report) return;
      publish('report.created', report, { estateId });
      if (isPotentiallyDangerous) publish('danger.flagged', report, { estateId, roles: MANAGERS });
    },
  );

  const incidentChanged = async ({ incidentId, estateId, mergedIncidentIds = [] }) => {
    if (streamCount() === 0) return;
    const incident = await getIncidentSummary(incidentId);
    if (incident) publish('incident.updated', incident, { estateId });
    if (mergedIncidentIds.length > 0) {
      publish(
        'incident.merged',
        { incidentIds: mergedIncidentIds, intoIncidentId: incidentId },
        { estateId },
      );
    }
  };
  on(EVENTS.INCIDENT_CREATED, 'live-incident', incidentChanged);
  on(EVENTS.INCIDENT_UPDATED, 'live-incident', incidentChanged);

  on(EVENTS.RECURRENCE_ALERT, 'live-recurrence', async ({ alertId, estateId }) => {
    if (streamCount() === 0) return;
    const alert = await getRecurrenceAlert(alertId);
    if (alert) publish('recurrence.alert', alert, { estateId, roles: MANAGERS });
  });

  const jobChanged =
    (name) =>
    async ({ assignmentId, estateId, technicianId }) => {
      if (streamCount() === 0) return;
      const job = await getAssignmentForEvent(assignmentId);
      if (!job) return;
      publish(name, job, { userId: technicianId });
      publish(name, job, { estateId, roles: MANAGERS });
    };
  on(EVENTS.ASSIGNMENT_CREATED, 'live-job', jobChanged('assignment.created'));
  on(EVENTS.ASSIGNMENT_UPDATED, 'live-job', jobChanged('assignment.updated'));

  on(EVENTS.NOTIFICATION_CREATED, 'live-notification', (n) => {
    publish('notification', toNotificationResponse(n), { userId: n.userId });
  });
}
