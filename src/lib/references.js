// Public references: PCN-000123 for reports, INC-000045 for incidents.
import { randomInt } from 'node:crypto';

const pad = (number) => String(number).padStart(6, '0');

/** @param {number} number Report.number */
export const formatReportRef = (number) => `PCN-${pad(number)}`;

/** @param {number} number Incident.number */
export const formatIncidentRef = (number) => `INC-${pad(number)}`;

/**
 * @param {string} reference e.g. "PCN-000123" (case-insensitive)
 * @returns {number | null} the report number, or null if the format is wrong
 */
export function parseReportRef(reference) {
  const match = /^PCN-(\d{1,9})$/i.exec(reference.trim());
  return match ? Number(match[1]) : null;
}

// No 0/O, 1/I/L: easy to read out over the phone.
const TRACKING_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** A new tracking code like "K7P-29Q" (31^6 ≈ 887 million combinations). */
export function generateTrackingCode() {
  const pick = () => TRACKING_ALPHABET[randomInt(TRACKING_ALPHABET.length)];
  const part = () => pick() + pick() + pick();
  return `${part()}-${part()}`;
}

/**
 * Normalises what a resident types: upper case, dash optional, spaces ignored.
 * @param {string} code
 */
export function normalizeTrackingCode(code) {
  const compact = code.toUpperCase().replace(/[\s-]/g, '');
  if (compact.length !== 6) return compact;
  return `${compact.slice(0, 3)}-${compact.slice(3)}`;
}
