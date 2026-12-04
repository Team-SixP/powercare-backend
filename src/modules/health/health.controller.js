import { checkHealth } from './health.service.js';

export async function getHealth(_req, res) {
  const health = await checkHealth();
  res.json({ data: health });
}
