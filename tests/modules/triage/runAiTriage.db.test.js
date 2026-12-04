import { jest, it, expect, beforeEach, afterEach } from '@jest/globals';
import { cleanup, createEstate, createReport, describeDb, prisma } from '../../helpers/db.js';

const { runAiTriage } = await import('../../../src/modules/triage/triage.service.js');
const { TriageError } = await import('../../../src/lib/triageClient.js');

let estate;
let report;

describeDb('runAiTriage (report.created → AI suggestion)', () => {
  beforeEach(async () => {
    const made = await createEstate();
    estate = made.estate;
    report = await createReport({
      building: made.buildings.A,
      unit: made.buildings.A.units[0],
      category: 'SOCKET',
      description: 'Socket sparking',
    });
  });
  afterEach(() => cleanup(estate.id));

  it('stores the suggestion and leaves the confirmed severity to humans', async () => {
    const request = jest.fn().mockResolvedValue({
      attempts: 2,
      result: {
        suggestedCategory: 'SPARKS_OR_SMOKE',
        urgency: 'HIGH',
        dangerFlags: ['sparks'],
        confidence: 0.9,
        modelVersion: 'test-1',
      },
    });

    const result = await runAiTriage(report.id, { request });

    expect(request).toHaveBeenCalledWith({
      reportId: report.id,
      description: 'Socket sparking',
      category: 'SOCKET',
    });
    expect(result).toMatchObject({
      status: 'COMPLETED',
      suggestedSeverity: 'HIGH',
      keywordFlagged: false,
    });
    const saved = await prisma.report.findUnique({
      where: { id: report.id },
      include: { triage: true },
    });
    expect(saved.triage).toMatchObject({
      status: 'COMPLETED',
      suggestedCategory: 'SPARKS_OR_SMOKE',
      suggestedSeverity: 'HIGH',
      dangerFlags: ['sparks'],
      confidence: 0.9,
      modelVersion: 'test-1',
      attempts: 2,
    });
    expect(saved.confirmedSeverity).toBeNull();
    expect(saved.category).toBe('SOCKET');
  });

  it('marks the triage FAILED when the AI is unavailable, without touching the report', async () => {
    const request = jest.fn().mockRejectedValue(
      Object.assign(new TriageError('Timed out after 5000 ms', { retryable: true }), {
        attempts: 3,
      }),
    );

    const result = await runAiTriage(report.id, { request });

    expect(result).toMatchObject({ status: 'FAILED' });
    const saved = await prisma.report.findUnique({
      where: { id: report.id },
      include: { triage: true },
    });
    expect(saved.triage).toMatchObject({
      status: 'FAILED',
      attempts: 3,
      lastError: 'Timed out after 5000 ms',
      suggestedSeverity: null,
    });
    expect(saved.status).toBe('REPORTED');
  });
});
