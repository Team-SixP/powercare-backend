// Public references: PCN-000123 for reports, INC-000045 for incidents.
import { randomInt } from 'node:crypto';

const pad = (n) => String(n).padStart(6, '0');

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
  const raw = code.toUpperCase().replace(/[\s-]/g, '');
  return raw.length === 6 ? `${raw.slice(0, 3)}-${raw.slice(3)}` : raw;
}
