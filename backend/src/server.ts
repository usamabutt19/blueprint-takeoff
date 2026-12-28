import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { z, ZodError } from 'zod';
import { config } from './config';
import { startForwardingEvents } from './controllers/event.controller';
import { createTables } from './db';
import { router } from './routes';
import { HttpError } from './utils/httpError';

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(router);

// Any error thrown in a controller or service ends up here (Express 5 also catches async errors).
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err instanceof ZodError) return res.status(400).json({ error: z.prettifyError(err) });
  if (err instanceof multer.MulterError) return res.status(400).json({ error: err.message });
  if ((err as { code?: string }).code === '22P02') return res.status(400).json({ error: 'Invalid id' }); // Postgres: not a UUID
  console.error(err);
  res.status(500).json({ error: 'Something went wrong' });
});

await createTables();
startForwardingEvents();
app.listen(config.port, () => console.log(`API running on http://localhost:${config.port} (MCP endpoint: /mcp)`));
