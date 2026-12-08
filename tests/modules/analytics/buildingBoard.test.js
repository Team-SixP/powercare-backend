import { jest, describe, it, expect } from '@jest/globals';

// Mock Prisma: covers how the board is put together, without a database.
const prisma = {
  building: { findMany: jest.fn() },
  report: { groupBy: jest.fn() },
  incident: { groupBy: jest.fn() },
};
jest.unstable_mockModule('../../../src/config/prisma.js', () => ({ prisma }));

const { buildingBoard } = await import('../../../src/modules/analytics/analytics.service.js');

describe('buildingBoard', () => {
  it('lists every building in natural order with its open figures', async () => {
    prisma.building.findMany.mockResolvedValue([
      { id: 'b10', name: 'Block 10' },
      { id: 'b2', name: 'Block 2' },
      { id: 'c', name: 'Block C' },
    ]);
    prisma.report.groupBy
      // by building + category
      .mockResolvedValueOnce([
        { buildingId: 'b2', category: 'LIGHTING', _count: { _all: 4 } },
        { buildingId: 'b10', category: 'NO_POWER', _count: { _all: 12 } },
        { buildingId: 'b10', category: 'SOCKET', _count: { _all: 1 } },
      ])
      // by building + flat
      .mockResolvedValueOnce([
        ...Array.from({ length: 12 }, (_, i) => ({ buildingId: 'b10', unitId: `u${i}` })),
        { buildingId: 'b2', unitId: 'x' },
      ])
      // dangerous, by building
      .mockResolvedValueOnce([{ buildingId: 'b10', _count: { _all: 1 } }]);
    prisma.incident.groupBy.mockResolvedValue([{ buildingId: 'b10', _count: { _all: 1 } }]);

    const board = await buildingBoard('estate-1');

    expect(board.map((b) => b.buildingName)).toEqual(['Block 2', 'Block 10', 'Block C']);
    expect(board[0]).toEqual({
      buildingId: 'b2',
      buildingName: 'Block 2',
      openReports: 4,
      affectedUnits: 1,
      dangerousOpen: 0,
      openIncidents: 0,
      hasOutage: false,
      openByCategory: [{ category: 'LIGHTING', count: 4 }],
    });
    expect(board[1]).toMatchObject({
      openReports: 13,
      affectedUnits: 12,
      dangerousOpen: 1,
      openIncidents: 1,
      hasOutage: true,
      openByCategory: [
        { category: 'NO_POWER', count: 12 },
        { category: 'SOCKET', count: 1 },
      ],
    });
    expect(board[2]).toMatchObject({ openReports: 0, hasOutage: false, openByCategory: [] });
    // Only open reports and incidents count.
    expect(prisma.report.groupBy.mock.calls[0][0].where).toEqual({
      estateId: 'estate-1',
      status: { not: 'RESOLVED' },
    });
  });
});
