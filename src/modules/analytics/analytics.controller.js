// analytics controller: thin handler for the dashboard figures.
import * as analytics from './analytics.service.js';

export async function getSummary(req, res) {
  res.json({ data: await analytics.getSummary(req.user, req.validated.query) });
}
