// incidents controller: thin handlers (read request → call service → send response).
import * as incidents from './incidents.service.js';

export async function listIncidents(req, res) {
  res.json(await incidents.listIncidents(req.user, req.validated.query));
}

export async function getIncident(req, res) {
  res.json({ data: await incidents.getIncident(req.user, req.validated.params.incidentId) });
}

export async function overrideType(req, res) {
  const { incidentId } = req.validated.params;
  res.json({ data: await incidents.overrideType(req.user, incidentId, req.validated.body) });
}

export async function updateStatus(req, res) {
  const { incidentId } = req.validated.params;
  res.json({ data: await incidents.updateStatus(req.user, incidentId, req.validated.body) });
}

export async function confirmSeverity(req, res) {
  const { incidentId } = req.validated.params;
  res.json({ data: await incidents.confirmSeverity(req.user, incidentId, req.validated.body) });
}
