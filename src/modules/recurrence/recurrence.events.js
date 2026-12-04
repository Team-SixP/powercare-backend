// Recurrence: report.created → raise or update a repeat-fault alert for the flat.
import { EVENTS, eventBus } from '../../events/eventBus.js';
import { checkRecurrence } from './recurrence.service.js';

/** @param {(event: string, name: string, fn: Function) => void} on */
export function registerRecurrenceEvents(on) {
  on(EVENTS.REPORT_CREATED, 'recurrence', async ({ reportId }) => {
    const result = await checkRecurrence(reportId);
    if (result) eventBus.emit(EVENTS.RECURRENCE_ALERT, { ...result, reportId });
  });
}
