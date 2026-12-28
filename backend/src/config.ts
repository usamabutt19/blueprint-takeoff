import path from 'node:path';

// Every value can be overridden with an environment variable.
// The defaults work for local development with docker compose.
export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://takeoff:takeoff@localhost:55432/takeoff',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:56379',
  // Uploaded files and rendered pages. Shared with the worker containers (see docker-compose.yml).
  dataDir: path.resolve(process.env.DATA_DIR ?? '../data'),
  // AI clients must send "Authorization: Bearer <token>" to use the MCP server.
  mcpToken: process.env.MCP_TOKEN ?? 'dev-mcp-token',
  // Width of the longest side of a rendered page. 6000 px is about 167 DPI on a 36" sheet.
  renderLongSide: Number(process.env.RENDER_LONG_SIDE ?? 6000),
  // Pages one worker renders at the same time. pdftoppm uses one CPU core, so 1 per container.
  workerConcurrency: Number(process.env.WORKER_CONCURRENCY ?? 1),
};
