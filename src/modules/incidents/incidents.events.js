import { EVENTS, emitAndWait } from '../../events/eventBus.js';
import { groupReport } from './incidents.service.js';

/** @param {(event: string, name: string, fn: Function) => void} on */
export function registerIncidentEvents(on) {
  on(EVENTS.REPORT_CREATED, 'grouping', async ({ reportId }) => {
    const grouping = await groupReport(reportId);
    if (!grouping) return;
    // Waited for, so the report's follow-up only counts as done once the incident news is out.
    await emitAndWait(grouping.created ? EVENTS.INCIDENT_CREATED : EVENTS.INCIDENT_UPDATED, {
      ...grouping,
      reportId,
    });
  });
}
