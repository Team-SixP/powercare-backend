// recurrence controller: thin handlers for recurrence alerts.
import * as recurrence from './recurrence.service.js';

export async function listRecurrenceAlerts(req, res) {
  res.json(await recurrence.listRecurrenceAlerts(req.user, req.validated.query));
}

export async function updateRecurrenceAlert(req, res) {
  const { alertId } = req.validated.params;
  res.json({ data: await recurrence.updateRecurrenceAlert(req.user, alertId, req.validated.body) });
}
