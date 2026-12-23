// What runs after a report is saved: grouping, AI triage, recurrence and notifications (the
// report.created handlers). It runs after the response, in this process, so a restart or a
// failure can cut it off; a missed DANGER_FLAG alert must not be one of the results.
// Report.followUpDoneAt is set once all of it has finished, and the recovery sweep runs it
// again for any report left without one. The handlers are safe to run twice: grouping skips
// grouped reports, triage reuses a finished result and alerts already sent are not repeated.
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { EVENTS, emitAndWait, trackRun } from '../../events/eventBus.js';

/** Younger reports may still be running in this process: leave them alone. */
export const RECOVERY_MIN_AGE_MS = 5 * 60_000;
/** Older ones are given up on, so a report that always fails isn't retried forever. */
export const RECOVERY_MAX_AGE_MS = 24 * 60 * 60_000;
export const RECOVERY_INTERVAL_MS = 5 * 60_000;
const RECOVERY_BATCH = 50;

/** Reports being followed up in this process, so recovery never runs one twice at once. */
const running = new Set();

/**
 * The report.created payload.
 * @param {{ id: string, estateId: string, buildingId: string, unitId: string|null,
 *   category: string, isPotentiallyDangerous: boolean, keywordFlags: string[], createdAt: Date }} report
 */
export const toReportCreatedEvent = (report) => ({
  reportId: report.id,
  estateId: report.estateId,
  buildingId: report.buildingId,
  unitId: report.unitId,
  category: report.category,
  isPotentiallyDangerous: report.isPotentiallyDangerous,
  keywordFlags: report.keywordFlags,
  createdAt: report.createdAt,
});

/**
 * Runs the report.created handlers and marks the report done if none failed. Never throws.
 * @param {ReturnType<typeof toReportCreatedEvent> & { recovered?: boolean }} event
 * @returns {Promise<boolean>} whether it all finished
 */
export async function runReportFollowUp(event) {
  if (running.has(event.reportId)) return false;
  running.add(event.reportId);
  try {
    const ok = await emitAndWait(EVENTS.REPORT_CREATED, event);
    if (ok) {
      await prisma.report.updateMany({
        where: { id: event.reportId },
        data: { followUpDoneAt: new Date() },
      });
    }
    return ok;
  } catch (err) {
    logger.error({ err, reportId: event.reportId }, 'Report follow-up failed');
    return false;
  } finally {
    running.delete(event.reportId);
  }
}

/**
 * Starts the follow-up without waiting for it; shutdown does wait for it.
 * @param {ReturnType<typeof toReportCreatedEvent>} event
 */
export function startReportFollowUp(event) {
  trackRun(runReportFollowUp(event));
}

/**
 * Runs the follow-up again for reports that never finished it, oldest first, one at a time.
 * @param {{ now?: Date, limit?: number }} [opts]
 * @returns {Promise<{ found: number, recovered: number }>}
 */
export async function recoverReportFollowUps({ now = new Date(), limit = RECOVERY_BATCH } = {}) {
  const reports = await prisma.report.findMany({
    where: {
      followUpDoneAt: null,
      createdAt: {
        gte: new Date(now.getTime() - RECOVERY_MAX_AGE_MS),
        lte: new Date(now.getTime() - RECOVERY_MIN_AGE_MS),
      },
    },
    orderBy: { createdAt: 'asc' },
    take: limit,
    select: {
      id: true,
      estateId: true,
      buildingId: true,
      unitId: true,
      category: true,
      isPotentiallyDangerous: true,
      keywordFlags: true,
      createdAt: true,
    },
  });
  let recovered = 0;
  for (const report of reports) {
    if (running.has(report.id)) continue;
    logger.warn({ reportId: report.id }, 'Running an unfinished report follow-up again');
    if (await runReportFollowUp({ ...toReportCreatedEvent(report), recovered: true })) {
      recovered++;
    }
  }
  return { found: reports.length, recovered };
}

/**
 * Sweeps now and then every intervalMs. Called by server.js.
 * @param {number} [intervalMs]
 * @returns {() => void} stops the sweeps
 */
export function scheduleReportRecovery(intervalMs = RECOVERY_INTERVAL_MS) {
  let busy = false;
  const sweep = () => {
    if (busy) return;
    busy = true;
    const run = recoverReportFollowUps()
      .then(
        ({ found, recovered }) => {
          if (found > 0) logger.info({ found, recovered }, 'Report follow-up recovery sweep');
        },
        (err) => logger.error({ err }, 'Report follow-up recovery sweep failed'),
      )
      .then(() => {
        busy = false;
        return true;
      });
    trackRun(run);
  };
  sweep();
  const timer = setInterval(sweep, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
