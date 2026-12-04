// triage service: the instant keyword danger check (inside the request) and the AI triage
// (report.created handler, after the response). The AI only suggests: its output goes to
// TriageResult and never into Report.confirmedSeverity.
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { requestTriage } from '../../lib/triageClient.js';

export { checkDanger } from './keywordRules.js';

/**
 * report.created handler: asks the AI service for a suggestion and stores it. On failure the
 * TriageResult is marked FAILED with the reason; the report itself is unaffected.
 * @param {string} reportId
 * @param {{ request?: typeof requestTriage }} [deps] for tests
 * @returns {Promise<null | { reportId: string, estateId: string, status: 'COMPLETED'|'FAILED',
 *   suggestedSeverity: string|null, dangerFlags: string[], confidence: number|null,
 *   keywordFlagged: boolean }>}
 */
export async function runAiTriage(reportId, { request = requestTriage } = {}) {
  const report = await prisma.report.findUnique({
    where: { id: reportId },
    select: {
      id: true,
      estateId: true,
      description: true,
      category: true,
      isPotentiallyDangerous: true,
    },
  });
  if (!report) return null;
  const summary = {
    reportId,
    estateId: report.estateId,
    keywordFlagged: report.isPotentiallyDangerous,
  };

  try {
    const { result: suggestion, attempts } = await request({
      reportId,
      description: report.description,
      category: report.category,
    });
    const triageFields = {
      status: 'COMPLETED',
      suggestedCategory: suggestion.suggestedCategory,
      suggestedSeverity: suggestion.urgency,
      dangerFlags: suggestion.dangerFlags,
      confidence: suggestion.confidence,
      modelVersion: suggestion.modelVersion,
      attempts,
      lastError: null,
      completedAt: new Date(),
    };
    await prisma.triageResult.upsert({
      where: { reportId },
      create: { reportId, ...triageFields },
      update: triageFields,
    });
    return {
      ...summary,
      status: 'COMPLETED',
      suggestedSeverity: suggestion.urgency,
      dangerFlags: suggestion.dangerFlags,
      confidence: suggestion.confidence,
    };
  } catch (err) {
    const triageFields = {
      status: 'FAILED',
      attempts: err.attempts ?? 1,
      lastError: String(err.message ?? 'Unknown error').slice(0, 300),
      completedAt: new Date(),
    };
    await prisma.triageResult.upsert({
      where: { reportId },
      create: { reportId, ...triageFields },
      update: triageFields,
    });
    logger.warn(
      { reportId, attempts: triageFields.attempts, reason: triageFields.lastError },
      'AI triage failed',
    );
    return {
      ...summary,
      status: 'FAILED',
      suggestedSeverity: null,
      dangerFlags: [],
      confidence: null,
    };
  }
}
