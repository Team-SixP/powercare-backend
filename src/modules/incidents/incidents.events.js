// Grouping: report.created → attach the report to an incident or open a new one.
import { EVENTS, eventBus } from '../../events/eventBus.js';
import { groupReport } from './incidents.service.js';

/** @param {(event: string, name: string, fn: Function) => void} on */
export function registerIncidentEvents(on) {
  on(EVENTS.REPORT_CREATED, 'grouping', async ({ reportId }) => {
    const grouping = await groupReport(reportId);
    if (!grouping) return;
    eventBus.emit(grouping.created ? EVENTS.INCIDENT_CREATED : EVENTS.INCIDENT_UPDATED, {
      ...grouping,
      reportId,
    });
  });
}
