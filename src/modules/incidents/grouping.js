// Pure rules for grouping reports into incidents (no database here, so they are easy to test).
import { FAULT_CATEGORIES, OUTAGE_CATEGORIES } from '../../lib/choices.js';

/** Only outage-type reports are grouped; other faults are handled as single reports. */
export const isGroupable = (category) => OUTAGE_CATEGORIES.includes(category);

/**
 * The type the system suggests for a building's incident.
 * One flat → UNIT_FAULT. Several flats, or a common-area report (lobby, stairwell) → BUILDING_FAULT.
 * @param {{ unitCount: number, hasCommonArea: boolean }} counts
 * @returns {'UNIT_FAULT'|'BUILDING_FAULT'}
 */
export function suggestBuildingIncidentType({ unitCount, hasCommonArea }) {
  return unitCount >= 2 || hasCommonArea ? 'BUILDING_FAULT' : 'UNIT_FAULT';
}

/**
 * True when outages are open in enough buildings to suggest a grid outage.
 * @param {Array<string>} buildingIds buildings with an open, recent outage incident
 * @param {number} minBuildings EstateSettings.gridOutageMinBuildings
 */
export function isGridOutage(buildingIds, minBuildings) {
  return new Set(buildingIds).size >= minBuildings;
}

const categoryLabel = (category) =>
  FAULT_CATEGORIES.find((option) => option.value === category)?.label ?? category;

/**
 * Title shown on the status board.
 * @param {'UNIT_FAULT'|'BUILDING_FAULT'|'GRID_OUTAGE'|'UNKNOWN'} type
 * @param {{ category?: string, buildingName?: string|null, unitLabel?: string|null, estateName?: string }} place
 */
export function incidentTitle(type, { category, buildingName, unitLabel, estateName }) {
  if (type === 'GRID_OUTAGE') return `Grid outage — ${estateName}`;
  if (type === 'UNIT_FAULT' && unitLabel) {
    return `${categoryLabel(category)} — ${buildingName}, Flat ${unitLabel}`;
  }
  return `Power outage — ${buildingName ?? estateName}`;
}
