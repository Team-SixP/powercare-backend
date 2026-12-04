// The AI triage contract (CLAUDE.md): the answer every triage provider must produce.
import { z } from 'zod';
import { FAULT_CATEGORIES, SEVERITIES, values } from './choices.js';

export const triageAnswerSchema = z.object({
  suggestedCategory: z.enum(values(FAULT_CATEGORIES)),
  urgency: z.enum(values(SEVERITIES)),
  dangerFlags: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  confidence: z.number().min(0).max(1),
  modelVersion: z.string().trim().min(1).max(100),
});

/**
 * The answer if it fits the contract, otherwise null.
 * @param {unknown} answer
 * @returns {null | { suggestedCategory: string, urgency: string, dangerFlags: string[],
 *   confidence: number, modelVersion: string }}
 */
export function toTriageAnswer(answer) {
  const parsed = triageAnswerSchema.safeParse(answer);
  return parsed.success ? parsed.data : null;
}
