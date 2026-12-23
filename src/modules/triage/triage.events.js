// AI triage: report.created → ask the AI service for a suggestion (after the response).
import { EVENTS, emitAndWait } from '../../events/eventBus.js';
import { runAiTriage } from './triage.service.js';

/** @param {(event: string, name: string, fn: Function) => void} on */
export function registerTriageEvents(on) {
  on(EVENTS.REPORT_CREATED, 'ai-triage', async ({ reportId }) => {
    const triage = await runAiTriage(reportId);
    if (triage) await emitAndWait(EVENTS.TRIAGE_COMPLETED, triage);
  });
}
