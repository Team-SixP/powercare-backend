// Recurrence: report.created → raise or update a repeat-fault alert for the flat.
import { EVENTS, emitAndWait } from '../../events/eventBus.js';
import { checkRecurrence } from './recurrence.service.js';

/** @param {(event: string, name: string, fn: Function) => void} on */
export function registerRecurrenceEvents(on) {
  on(EVENTS.REPORT_CREATED, 'recurrence', async ({ reportId }) => {
    const recurrence = await checkRecurrence(reportId);
    if (recurrence) await emitAndWait(EVENTS.RECURRENCE_ALERT, { ...recurrence, reportId });
  });
}
