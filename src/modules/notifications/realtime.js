// Live updates over Server-Sent Events: open streams and who receives which event.
// In-process only (one API instance); each stream remembers the estates its user may see.

const PING_MS = 25_000;
const MAX_STREAMS_PER_USER = 5;

/** @type {Set<{ user: { id: string, role: string }, estateIds: string[] | null, res: import('express').Response, ping: NodeJS.Timeout }>} */
const clients = new Set();
let lastId = 0;

/**
 * Turns the response into an event stream for this user.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {{ user: { id: string, role: string }, estateIds: string[] | null }} who
 *   estateIds null = every estate (admins)
 */
export function openStream(req, res, { user, estateIds }) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // no proxy buffering
  });
  res.write('retry: 5000\n: connected\n\n');

  // A user with many tabs open: keep the newest streams.
  const userStreams = [...clients].filter((client) => client.user.id === user.id);
  const extraStreams = userStreams.length - MAX_STREAMS_PER_USER + 1;
  for (let i = 0; i < extraStreams; i++) close(userStreams[i]);

  const ping = setInterval(() => res.write(': ping\n\n'), PING_MS);
  ping.unref();
  const client = { user, estateIds, res, ping };
  clients.add(client);
  req.on('close', () => {
    clearInterval(ping);
    clients.delete(client);
  });
}

function close(client) {
  clearInterval(client.ping);
  clients.delete(client);
  client.res.end();
}

/** Number of open streams (handlers skip work when nobody is listening). */
export const streamCount = () => clients.size;

/**
 * Sends an event to the matching streams.
 * @param {string} event e.g. 'incident.updated'
 * @param {unknown} data sent as JSON
 * @param {{ estateId?: string, userId?: string, roles?: string[] }} to
 */
export function publish(event, data, { estateId, userId, roles } = {}) {
  const id = Math.max(Date.now(), lastId + 1);
  lastId = id;
  const message = `event: ${event}\nid: ${id}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of clients) {
    if (userId && client.user.id !== userId) continue;
    if (estateId && client.estateIds && !client.estateIds.includes(estateId)) continue;
    if (roles && !roles.includes(client.user.role)) continue;
    client.res.write(message);
  }
}

/** Ends every stream (on shutdown, so the server can close). */
export function closeAllStreams() {
  [...clients].forEach(close);
}
