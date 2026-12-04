// How jobs are shown in API responses (shared by the assignments and incidents services).
import { FAULT_CATEGORIES } from '../../lib/choices.js';
import { formatIncidentRef, formatReportRef } from '../../lib/references.js';

const categoryLabel = (v) => FAULT_CATEGORIES.find((c) => c.value === v)?.label ?? v;

const person = { select: { id: true, fullName: true } };
const activeOnly = { isActive: true };

/** Prisma include for toAssignmentResponse. */
export const assignmentInclude = {
  technician: { select: { id: true, fullName: true, phone: true } },
  assignedBy: person,
  confirmedBy: person,
  incident: {
    select: {
      id: true,
      number: true,
      title: true,
      status: true,
      estateId: true,
      buildingId: true,
      estate: { select: { name: true } },
      building: { select: { name: true } },
    },
  },
  report: {
    select: {
      id: true,
      number: true,
      category: true,
      status: true,
      estateId: true,
      buildingId: true,
      unitId: true,
      estate: { select: { name: true } },
      building: { select: { name: true } },
      unit: { select: { label: true } },
    },
  },
};

/** The job's state, from its timestamps. */
export function assignmentState(a) {
  if (!a.isActive) return 'REASSIGNED';
  if (a.confirmedAt) return 'CONFIRMED';
  if (a.completedAt) return 'AWAITING_CONFIRMATION';
  if (a.startedAt) return 'IN_PROGRESS';
  return 'ASSIGNED';
}

function target(a) {
  if (a.incident) {
    const i = a.incident;
    return {
      kind: 'INCIDENT',
      id: i.id,
      reference: formatIncidentRef(i.number),
      title: i.title,
      status: i.status,
      location: {
        estateId: i.estateId,
        estateName: i.estate.name,
        buildingId: i.buildingId,
        buildingName: i.building?.name ?? null,
        unitId: null,
        unitLabel: null,
      },
    };
  }
  const r = a.report;
  return {
    kind: 'REPORT',
    id: r.id,
    reference: formatReportRef(r.number),
    title: `${categoryLabel(r.category)} — ${r.building.name}${r.unit ? `, Flat ${r.unit.label}` : ''}`,
    status: r.status,
    location: {
      estateId: r.estateId,
      estateName: r.estate.name,
      buildingId: r.buildingId,
      buildingName: r.building.name,
      unitId: r.unitId,
      unitLabel: r.unit?.label ?? null,
    },
  };
}

/**
 * The Assignment shape of the API.
 * @param {object} a an assignment loaded with assignmentInclude
 */
export function toAssignmentResponse(a) {
  return {
    id: a.id,
    state: assignmentState(a),
    target: target(a),
    technician: a.technician,
    assignedBy: a.assignedBy,
    note: a.note,
    isActive: a.isActive,
    assignedAt: a.assignedAt,
    startedAt: a.startedAt,
    completedAt: a.completedAt,
    workDone: a.workDone,
    confirmedAt: a.confirmedAt,
    confirmedBy: a.confirmedBy,
    sentBackReason: a.sentBackReason,
    sentBackAt: a.sentBackAt,
    reassignedAt: a.reassignedAt,
    reassignedReason: a.reassignedReason,
  };
}

/**
 * Prisma filter for a job state (the inverse of assignmentState).
 * @param {'ASSIGNED'|'IN_PROGRESS'|'AWAITING_CONFIRMATION'|'CONFIRMED'|'REASSIGNED'} state
 */
export function stateFilter(state) {
  switch (state) {
    case 'ASSIGNED':
      return { ...activeOnly, startedAt: null };
    case 'IN_PROGRESS':
      return { ...activeOnly, startedAt: { not: null }, completedAt: null, confirmedAt: null };
    case 'AWAITING_CONFIRMATION':
      return { ...activeOnly, completedAt: { not: null }, confirmedAt: null };
    case 'CONFIRMED':
      return { ...activeOnly, confirmedAt: { not: null } };
    case 'REASSIGNED':
      return { isActive: false };
    default:
      return {};
  }
}
