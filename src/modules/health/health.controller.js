import { checkHealth } from './health.service.js';

export async function getHealth(_req, res) {
  const data = await checkHealth();
  res.json({ data });
}
