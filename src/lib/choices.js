// Choice lists with display labels, shared by validation and GET /public/meta.
// Values must match the Prisma enums (a test checks this).

export const FAULT_CATEGORIES = [
  { value: 'NO_POWER', label: 'No power', isOutage: true },
  { value: 'PARTIAL_POWER', label: 'Partial power', isOutage: true },
  { value: 'VOLTAGE_FLUCTUATION', label: 'Voltage fluctuation', isOutage: true },
  { value: 'SOCKET', label: 'Socket', isOutage: false },
  { value: 'LIGHTING', label: 'Lighting', isOutage: false },
  { value: 'SWITCH', label: 'Switch', isOutage: false },
  { value: 'BREAKER_TRIPPING', label: 'Breaker keeps tripping', isOutage: false },
  { value: 'METER', label: 'Meter', isOutage: false },
  { value: 'WIRING', label: 'Wiring', isOutage: false },
  { value: 'SPARKS_OR_SMOKE', label: 'Sparks or smoke', isOutage: false },
  { value: 'OTHER', label: 'Other', isOutage: false },
];

/** Categories the grouping handler may combine into building / grid incidents. */
export const OUTAGE_CATEGORIES = FAULT_CATEGORIES.filter((category) => category.isOutage).map(
  (category) => category.value,
);

export const WORK_STATUSES = [
  { value: 'REPORTED', label: 'Reported' },
  { value: 'ASSIGNED', label: 'Assigned' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'RESOLVED', label: 'Resolved' },
];

export const SEVERITIES = [
  { value: 'LOW', label: 'Low' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'HIGH', label: 'High' },
  { value: 'CRITICAL', label: 'Critical' },
];

export const INCIDENT_TYPES = [
  { value: 'GRID_OUTAGE', label: 'Grid outage' },
  { value: 'BUILDING_FAULT', label: 'Building fault' },
  { value: 'UNIT_FAULT', label: 'Single-flat fault' },
  { value: 'UNKNOWN', label: 'Unknown' },
];

export const ALERT_STATUSES = [
  { value: 'OPEN', label: 'Open' },
  { value: 'ACKNOWLEDGED', label: 'Acknowledged' },
  { value: 'INSPECTION_SCHEDULED', label: 'Inspection scheduled' },
  { value: 'CLOSED', label: 'Closed' },
];

export const UPLOAD_LIMITS = Object.freeze({
  maxPhotos: 4,
  maxPhotoBytes: 5 * 1024 * 1024,
  allowedTypes: ['image/jpeg', 'image/png', 'image/webp'],
});

export const values = (list) => list.map((choice) => choice.value);
