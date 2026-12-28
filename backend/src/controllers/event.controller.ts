import type { Request, Response } from 'express';
import { subscribe } from '../queue';

// Browsers that are currently connected to /api/events.
const clients = new Set<Response>();

/** Called once at startup: every event from Redis is sent on to every connected browser. */
export function startForwardingEvents() {
  subscribe((event) => {
    const message = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of clients) res.write(message);
  });
}

/**
 * Server-Sent Events: an HTTP response that stays open, with one "data:" line per event.
 * Simpler than WebSockets for one-way updates, and the browser reconnects by itself.
 */
export function stream(req: Request, res: Response) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.write('retry: 2000\n\n'); // reconnect after 2 s if the connection drops
  clients.add(res);

  const keepAlive = setInterval(() => res.write(': ping\n\n'), 15_000);
  req.on('close', () => {
    clearInterval(keepAlive);
    clients.delete(res);
  });
}
