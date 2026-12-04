// How jobs are shown in API responses (shared by the assignments and incidents services).
import { FAULT_CATEGORIES } from '../../lib/choices.js';
import { formatIncidentRef, formatReportRef } from '../../lib/references.js';

const categoryLabel = (category) =>
  FAULT_CATEGORIES.find((option) => option.value === category)?.label ?? category;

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
export function assignmentState(assignment) {
  if (!assignment.isActive) return 'REASSIGNED';
  if (assignment.confirmedAt) return 'CONFIRMED';
  if (assignment.completedAt) return 'AWAITING_CONFIRMATION';
  if (assignment.startedAt) return 'IN_PROGRESS';
  return 'ASSIGNED';
}

function target(assignment) {
  if (assignment.incident) {
    const incident = assignment.incident;
    return {
      kind: 'INCIDENT',
      id: incident.id,
      reference: formatIncidentRef(incident.number),
      title: incident.title,
      status: incident.status,
      location: {
        estateId: incident.estateId,
        estateName: incident.estate.name,
        buildingId: incident.buildingId,
        buildingName: incident.building?.name ?? null,
        unitId: null,
        unitLabel: null,
      },
    };
  }
  const report = assignment.report;
  let title = `${categoryLabel(report.category)} — ${report.building.name}`;
  if (report.unit) title += `, Flat ${report.unit.label}`;
  return {
    kind: 'REPORT',
    id: report.id,
    reference: formatReportRef(report.number),
    title,
    status: report.status,
    location: {
      estateId: report.estateId,
      estateName: report.estate.name,
      buildingId: report.buildingId,
      buildingName: report.building.name,
      unitId: report.unitId,
      unitLabel: report.unit?.label ?? null,
    },
  };
}

/**
 * The Assignment shape of the API.
 * @param {object} assignment an assignment loaded with assignmentInclude
 */
export function toAssignmentResponse(assignment) {
  return {
    id: assignment.id,
    state: assignmentState(assignment),
    target: target(assignment),
    technician: assignment.technician,
    assignedBy: assignment.assignedBy,
    note: assignment.note,
    isActive: assignment.isActive,
    assignedAt: assignment.assignedAt,
    startedAt: assignment.startedAt,
    completedAt: assignment.completedAt,
    workDone: assignment.workDone,
    confirmedAt: assignment.confirmedAt,
    confirmedBy: assignment.confirmedBy,
    sentBackReason: assignment.sentBackReason,
    sentBackAt: assignment.sentBackAt,
    reassignedAt: assignment.reassignedAt,
    reassignedReason: assignment.reassignedReason,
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
