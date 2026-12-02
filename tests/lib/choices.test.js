import { describe, it, expect } from '@jest/globals';
import { $Enums } from '@prisma/client';
import {
  ALERT_STATUSES,
  FAULT_CATEGORIES,
  INCIDENT_TYPES,
  SEVERITIES,
  values,
  WORK_STATUSES,
} from '../../src/lib/choices.js';

describe('choice lists', () => {
  it.each([
    ['FaultCategory', FAULT_CATEGORIES],
    ['WorkStatus', WORK_STATUSES],
    ['Severity', SEVERITIES],
    ['IncidentType', INCIDENT_TYPES],
    ['AlertStatus', ALERT_STATUSES],
  ])('match the Prisma enum %s', (name, list) => {
    expect(values(list).sort()).toEqual(Object.values($Enums[name]).sort());
  });
});
