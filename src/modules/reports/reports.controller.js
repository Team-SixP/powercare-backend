// reports controller: thin handlers for staff report screens.
import * as reports from './reports.service.js';

const id = (req) => req.validated.params.reportId;

export async function listReports(req, res) {
  res.json(await reports.listReports(req.user, req.validated.query));
}

export async function getReport(req, res) {
  res.json({ data: await reports.getReport(req.user, id(req)) });
}

export async function updateReportStatus(req, res) {
  res.json({ data: await reports.updateReportStatus(req.user, id(req), req.validated.body) });
}

export async function confirmReportSeverity(req, res) {
  res.json({ data: await reports.confirmReportSeverity(req.user, id(req), req.validated.body) });
}
