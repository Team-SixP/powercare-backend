import { describe, it, expect } from '@jest/globals';
import {
  incidentTitle,
  isGridOutage,
  isGroupable,
  suggestBuildingIncidentType,
} from '../../../src/modules/incidents/grouping.js';

describe('grouping rules', () => {
  it('groups only outage-type categories', () => {
    expect(isGroupable('NO_POWER')).toBe(true);
    expect(isGroupable('PARTIAL_POWER')).toBe(true);
    expect(isGroupable('VOLTAGE_FLUCTUATION')).toBe(true);
    expect(isGroupable('SOCKET')).toBe(false);
    expect(isGroupable('SPARKS_OR_SMOKE')).toBe(false);
  });

  it('suggests UNIT_FAULT for one flat and BUILDING_FAULT for several or a common area', () => {
    expect(suggestBuildingIncidentType({ unitCount: 1, hasCommonArea: false })).toBe('UNIT_FAULT');
    expect(suggestBuildingIncidentType({ unitCount: 2, hasCommonArea: false })).toBe(
      'BUILDING_FAULT',
    );
    expect(suggestBuildingIncidentType({ unitCount: 0, hasCommonArea: true })).toBe(
      'BUILDING_FAULT',
    );
  });

  it('counts distinct buildings for a grid outage', () => {
    expect(isGridOutage(['a', 'a', 'a'], 2)).toBe(false);
    expect(isGridOutage(['a', 'b'], 2)).toBe(true);
    expect(isGridOutage(['a', 'b'], 3)).toBe(false);
  });

  it('builds readable titles', () => {
    const place = {
      category: 'NO_POWER',
      buildingName: 'Block B',
      unitLabel: '4B',
      estateName: 'Sunrise',
    };
    expect(incidentTitle('UNIT_FAULT', place)).toBe('No power — Block B, Flat 4B');
    expect(incidentTitle('BUILDING_FAULT', place)).toBe('Power outage — Block B');
    expect(incidentTitle('GRID_OUTAGE', place)).toBe('Grid outage — Sunrise');
  });
});
