// public service: no-login QR endpoints for residents.
import bcrypt from 'bcryptjs';
import { env } from '../../config/env.js';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../lib/AppError.js';
import {
  ALERT_STATUSES,
  FAULT_CATEGORIES,
  INCIDENT_TYPES,
  SEVERITIES,
  UPLOAD_LIMITS,
  WORK_STATUSES,
} from '../../lib/choices.js';
import { uploadImage } from '../../lib/cloudinary.js';
import {
  formatIncidentRef,
  formatReportRef,
  generateTrackingCode,
  normalizeTrackingCode,
  parseReportRef,
} from '../../lib/references.js';
import { EVENTS, eventBus } from '../../events/eventBus.js';
import { checkDanger } from '../triage/triage.service.js';

const TRACKING_ROUNDS = env.NODE_ENV === 'test' ? 4 : 10;
// Compared against when the reference doesn't exist, so both cases take the same time.
const DUMMY_HASH = bcrypt.hashSync('XXX-XXX', TRACKING_ROUNDS);

const qrNotFound = () => new AppError(404, 'QR_NOT_FOUND', 'This QR code is not recognised');
const trackingNotFound = () =>
  new AppError(404, 'TRACKING_NOT_FOUND', 'No report matches this reference and tracking code');

/** Choice lists and upload limits for the frontend. */
export function getMeta() {
  return {
    faultCategories: FAULT_CATEGORIES,
    workStatuses: WORK_STATUSES,
    severities: SEVERITIES,
    incidentTypes: INCIDENT_TYPES,
    alertStatuses: ALERT_STATUSES,
    uploads: UPLOAD_LIMITS,
  };
}

/**
 * Finds the flat or building behind a QR token. Flat QR codes are checked first.
 * @param {string} qrToken
 * @returns {Promise<{ kind: 'UNIT'|'BUILDING', estateId: string, buildingId: string, unitId: string|null,
 *   estateName: string, buildingName: string, unitLabel: string|null }>}
 * @throws {AppError} 404 QR_NOT_FOUND
 */
async function findLocation(qrToken) {
  const unit = await prisma.unit.findUnique({
    where: { qrToken },
    include: { building: { include: { estate: true } } },
  });
  if (unit) {
    return {
      kind: 'UNIT',
      estateId: unit.building.estateId,
      buildingId: unit.buildingId,
      unitId: unit.id,
      estateName: unit.building.estate.name,
      buildingName: unit.building.name,
      unitLabel: unit.label,
    };
  }
  const building = await prisma.building.findUnique({
    where: { qrToken },
    include: { estate: true },
  });
  if (building) {
    return {
      kind: 'BUILDING',
      estateId: building.estateId,
      buildingId: building.id,
      unitId: null,
      estateName: building.estate.name,
      buildingName: building.name,
      unitLabel: null,
    };
  }
  throw qrNotFound();
}

/**
 * What a resident sees after scanning a QR code. No IDs are exposed.
 * @param {string} qrToken
 */
export async function resolveQrCode(qrToken) {
  const { kind, estateName, buildingName, unitLabel } = await findLocation(qrToken);
  return { kind, estateName, buildingName, unitLabel };
}

/**
 * Uploads photos for a saved report. A failed upload never fails the report: it is logged
 * and the photo is skipped, and the receipt says how many were stored.
 * @returns {Promise<number>} photos stored
 */
async function savePhotos(report, files) {
  if (files.length === 0) return 0;
  const ref = formatReportRef(report.number).toLowerCase();
  const results = await Promise.allSettled(
    files.map((file, i) => uploadImage(file.buffer, `${ref}-${i + 1}`)),
  );
  const rows = [];
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') {
      rows.push({
        reportId: report.id,
        url: result.value.url,
        publicId: result.value.publicId,
        mimeType: files[i].mimetype,
        sizeBytes: files[i].size,
      });
    } else {
      logger.error({ err: result.reason, reportId: report.id }, 'Photo upload failed');
    }
  });
  if (rows.length > 0) await prisma.reportPhoto.createMany({ data: rows });
  return rows.length;
}

/**
 * Saves a resident's report from a QR code, runs the instant danger check and emits
 * report.created for grouping, AI triage, recurrence and notifications.
 * @param {{ qrToken: string, category: string, description: string, reporterName?: string,
 *   reporterPhone?: string }} input
 * @param {Array<{ buffer: Buffer, mimetype: string, size: number }>} files
 * @returns {Promise<{ reference: string, trackingCode: string, status: string,
 *   isPotentiallyDangerous: boolean, safetyAdvice: string[], photoCount: number, createdAt: Date }>}
 * @throws {AppError} 404 QR_NOT_FOUND
 */
export async function createReport(input, files = []) {
  const location = await findLocation(input.qrToken);
  const danger = checkDanger(input);
  const trackingCode = generateTrackingCode();

  const report = await prisma.report.create({
    data: {
      estateId: location.estateId,
      buildingId: location.buildingId,
      unitId: location.unitId,
      reporterName: input.reporterName ?? null,
      reporterPhone: input.reporterPhone ?? null,
      trackingCodeHash: await bcrypt.hash(trackingCode, TRACKING_ROUNDS),
      channel: 'QR',
      category: input.category,
      description: input.description,
      keywordFlags: danger.keywordFlags,
      isPotentiallyDangerous: danger.isPotentiallyDangerous,
      statusHistory: {
        create: { fromStatus: null, toStatus: 'REPORTED', note: 'Reported via QR code' },
      },
      triage: { create: { status: 'PENDING' } },
    },
  });

  const photoCount = await savePhotos(report, files);

  eventBus.emit(EVENTS.REPORT_CREATED, {
    reportId: report.id,
    estateId: report.estateId,
    buildingId: report.buildingId,
    unitId: report.unitId,
    category: report.category,
    isPotentiallyDangerous: report.isPotentiallyDangerous,
    keywordFlags: report.keywordFlags,
    createdAt: report.createdAt,
  });

  return {
    reference: formatReportRef(report.number),
    trackingCode,
    status: report.status,
    isPotentiallyDangerous: report.isPotentiallyDangerous,
    safetyAdvice: danger.safetyAdvice,
    photoCount,
    createdAt: report.createdAt,
  };
}

/**
 * A report's progress, for the resident who holds its reference and tracking code.
 * @param {{ reference: string, trackingCode: string }} input
 * @throws {AppError} 404 TRACKING_NOT_FOUND (same answer for a wrong reference or a wrong code)
 */
export async function trackReport({ reference, trackingCode }) {
  const number = parseReportRef(reference);
  const report =
    number === null
      ? null
      : await prisma.report.findUnique({
          where: { number },
          include: {
            building: { select: { name: true } },
            unit: { select: { label: true } },
            incident: { select: { number: true, title: true, status: true, reportCount: true } },
            statusHistory: {
              orderBy: { createdAt: 'asc' },
              select: { toStatus: true, createdAt: true },
            },
          },
        });
  const codeOk = await bcrypt.compare(
    normalizeTrackingCode(trackingCode),
    report?.trackingCodeHash ?? DUMMY_HASH,
  );
  if (!report || !codeOk) throw trackingNotFound();

  return {
    reference: formatReportRef(report.number),
    category: report.category,
    status: report.status,
    buildingName: report.building.name,
    unitLabel: report.unit?.label ?? null,
    isPotentiallyDangerous: report.isPotentiallyDangerous,
    incident: report.incident && {
      reference: formatIncidentRef(report.incident.number),
      title: report.incident.title,
      status: report.incident.status,
      reportCount: report.incident.reportCount,
    },
    history: report.statusHistory.map((h) => ({ status: h.toStatus, at: h.createdAt })),
    createdAt: report.createdAt,
    resolvedAt: report.resolvedAt,
  };
}
