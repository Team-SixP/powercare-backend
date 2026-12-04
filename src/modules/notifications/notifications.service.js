// notifications service: in-app notifications for staff: creating them (event handlers),
// listing them and marking them read.
import { prisma } from '../../config/prisma.js';
import { AppError } from '../../lib/AppError.js';
import { toPageMeta, toSkipTake } from '../../lib/pagination.js';
import { FAULT_CATEGORIES } from '../../lib/choices.js';
import { formatIncidentRef, formatReportRef } from '../../lib/references.js';
import { EVENTS, eventBus } from '../../events/eventBus.js';

const categoryLabel = (value) => FAULT_CATEGORIES.find((c) => c.value === value)?.label ?? value;
const TYPE_LABELS = {
  UNIT_FAULT: 'a single-flat fault',
  BUILDING_FAULT: 'a building fault',
  GRID_OUTAGE: 'a grid outage',
};
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const place = (r) =>
  r.unit ? `${r.building.name}, Flat ${r.unit.label}` : `${r.building.name} (common area)`;

/**
 * Who gets an estate's alerts: its active managers. If the estate has none, the active admins,
 * so an alert is never lost.
 * @param {string} estateId
 * @returns {Promise<string[]>} user ids
 */
export async function findEstateRecipients(estateId) {
  const managers = await prisma.user.findMany({
    where: { role: 'MANAGER', isActive: true, estateRoles: { some: { estateId } } },
    select: { id: true },
  });
  if (managers.length > 0) return managers.map((u) => u.id);
  const admins = await prisma.user.findMany({
    where: { role: 'ADMIN', isActive: true },
    select: { id: true },
  });
  return admins.map((u) => u.id);
}

/**
 * Creates one notification per recipient and announces each on the event bus (for SSE).
 * @param {string[]} userIds
 * @param {{ type: string, title: string, body: string, data?: object }} message
 * @returns {Promise<object[]>} the notifications created
 */
export async function notifyUsers(userIds, { type, title, body, data }) {
  if (userIds.length === 0) return [];
  const rows = await prisma.notification.createManyAndReturn({
    data: userIds.map((userId) => ({ userId, type, title, body, data })),
  });
  rows.forEach((n) => eventBus.emit(EVENTS.NOTIFICATION_CREATED, n));
  return rows;
}

const notifyEstate = async (estateId, message) =>
  notifyUsers(await findEstateRecipients(estateId), message);

const loadReport = (reportId) =>
  prisma.report.findUnique({
    where: { id: reportId },
    select: {
      id: true,
      number: true,
      estateId: true,
      category: true,
      keywordFlags: true,
      isPotentiallyDangerous: true,
      building: { select: { name: true } },
      unit: { select: { label: true } },
    },
  });

/**
 * A new report: dangerous ones raise DANGER_FLAG straight away. Non-outage reports raise
 * NEW_REPORT; outage reports are announced through their incident instead (no 12 alerts for
 * one outage).
 * @param {{ reportId: string, isPotentiallyDangerous: boolean, category: string }} event
 * @param {(category: string) => boolean} isGroupable
 */
export async function notifyReportCreated({ reportId }, isGroupable) {
  const r = await loadReport(reportId);
  if (!r) return [];
  const ref = formatReportRef(r.number);
  if (r.isPotentiallyDangerous) {
    const signs = r.keywordFlags.length > 0 ? r.keywordFlags.join(', ') : categoryLabel(r.category);
    return notifyEstate(r.estateId, {
      type: 'DANGER_FLAG',
      title: `Danger flagged: ${place(r)}`,
      body: `${ref} · ${signs}. Check it as soon as possible.`,
      data: { reportId: r.id },
    });
  }
  if (isGroupable(r.category)) return [];
  return notifyEstate(r.estateId, {
    type: 'NEW_REPORT',
    title: `New report: ${categoryLabel(r.category)}`,
    body: `${ref} · ${place(r)}`,
    data: { reportId: r.id },
  });
}

/**
 * Grouping results: a new incident raises INCIDENT_CREATED; an incident whose suggested type
 * grew (one flat → building → grid) raises INCIDENT_UPDATED. Reports simply joining an incident
 * don't notify anyone.
 * @param {{ incidentId: string, created: boolean, typeChange: object|null }} result
 */
export async function notifyIncidentChange({ incidentId, created, typeChange }) {
  if (!created && !typeChange) return [];
  const incident = await prisma.incident.findUnique({ where: { id: incidentId } });
  if (!incident) return [];
  const ref = formatIncidentRef(incident.number);
  const counts = `${plural(incident.reportCount, 'report')}, ${plural(incident.affectedUnitCount, 'flat')}`;
  if (created) {
    return notifyEstate(incident.estateId, {
      type: 'INCIDENT_CREATED',
      title: `New incident: ${incident.title}`,
      body: `${ref} · ${counts}`,
      data: { incidentId },
    });
  }
  return notifyEstate(incident.estateId, {
    type: 'INCIDENT_UPDATED',
    title: `Incident grew: ${incident.title}`,
    body: `${ref} now looks like ${TYPE_LABELS[typeChange.to] ?? typeChange.to} · ${counts}`,
    data: { incidentId },
  });
}

/**
 * A new repeat-fault alert raises RECURRENCE_ALERT (updates to an existing alert don't).
 * @param {{ alertId: string, created: boolean }} result
 */
export async function notifyRecurrence({ alertId, created }) {
  if (!created) return [];
  const alert = await prisma.recurrenceAlert.findUnique({
    where: { id: alertId },
    include: { unit: { include: { building: true } } },
  });
  if (!alert) return [];
  return notifyEstate(alert.unit.building.estateId, {
    type: 'RECURRENCE_ALERT',
    title: `Repeat fault: ${alert.unit.building.name}, Flat ${alert.unit.label}`,
    body: `${categoryLabel(alert.category)} reported ${alert.occurrenceCount} times in ${alert.windowDays} days`,
    data: { alertId, unitId: alert.unitId },
  });
}

/**
 * The AI found danger signs the keyword check missed: alert the managers so a human looks at it.
 * The AI's opinion stays a suggestion; nothing on the report changes.
 * @param {{ reportId: string, status: string, keywordFlagged: boolean, dangerFlags: string[],
 *   suggestedSeverity: string|null, confidence: number|null }} result
 */
export async function notifyAiDanger(result) {
  const worrying = result.dangerFlags.length > 0 || result.suggestedSeverity === 'CRITICAL';
  if (result.status !== 'COMPLETED' || result.keywordFlagged || !worrying) return [];
  const r = await loadReport(result.reportId);
  if (!r) return [];
  const signs = result.dangerFlags.length > 0 ? `: ${result.dangerFlags.join(', ')}` : '';
  return notifyEstate(r.estateId, {
    type: 'DANGER_FLAG',
    title: `AI flagged possible danger: ${place(r)}`,
    body: `${formatReportRef(r.number)} · AI suggests ${result.suggestedSeverity} (${Math.round((result.confidence ?? 0) * 100)}%)${signs}. Please check.`,
    data: { reportId: r.id },
  });
}

// ───────────────────────────── Staff endpoints ─────────────────────────────

/** The Notification shape of the API. */
export const toNotificationResponse = (n) => ({
  id: n.id,
  type: n.type,
  title: n.title,
  body: n.body,
  data: n.data ?? {},
  readAt: n.readAt,
  createdAt: n.createdAt,
});

/**
 * The user's notifications, newest first, with the unread count for the badge.
 * @param {string} userId
 * @param {{ unread?: boolean, page: number, pageSize: number }} query
 */
export async function listNotifications(userId, query) {
  const where = { userId, ...(query.unread && { readAt: null }) };
  const [rows, total, unreadCount] = await prisma.$transaction([
    prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, ...toSkipTake(query) }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);
  return {
    data: rows.map(toNotificationResponse),
    meta: { ...toPageMeta(query, total), unreadCount },
  };
}

/**
 * Marks one of the user's notifications as read (already read is fine).
 * @param {string} userId
 * @param {string} notificationId
 * @throws {AppError} 404 NOT_FOUND when it doesn't exist or belongs to someone else
 */
export async function markRead(userId, notificationId) {
  const { count } = await prisma.notification.updateMany({
    where: { id: notificationId, userId, readAt: null },
    data: { readAt: new Date() },
  });
  if (count > 0) return;
  const exists = await prisma.notification.count({ where: { id: notificationId, userId } });
  if (!exists) throw new AppError(404, 'NOT_FOUND', 'Notification not found');
}

/** @param {string} userId */
export async function markAllRead(userId) {
  await prisma.notification.updateMany({
    where: { userId, readAt: null },
    data: { readAt: new Date() },
  });
}
