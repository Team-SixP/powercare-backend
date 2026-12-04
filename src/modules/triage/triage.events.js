// AI triage: report.created → ask the AI service for a suggestion (after the response).
import { EVENTS, eventBus } from '../../events/eventBus.js';
import { runAiTriage } from './triage.service.js';

/** @param {(event: string, name: string, fn: Function) => void} on */
export function registerTriageEvents(on) {
  on(EVENTS.REPORT_CREATED, 'ai-triage', async ({ reportId }) => {
    const result = await runAiTriage(reportId);
    if (result) eventBus.emit(EVENTS.TRIAGE_COMPLETED, result);
  });
}
