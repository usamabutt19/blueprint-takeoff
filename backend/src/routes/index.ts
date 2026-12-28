import { Router } from 'express';
import * as documents from '../controllers/document.controller';
import * as events from '../controllers/event.controller';
import * as pages from '../controllers/page.controller';
import * as shapes from '../controllers/shape.controller';
import { handleMcpRequest } from '../mcp/mcpServer';

// Every URL of the API in one place.
export const router = Router();

router.get('/api/documents', documents.list);
router.post('/api/documents', documents.receiveFiles, documents.upload);
router.get('/api/documents/:id', documents.get);
router.post('/api/documents/:id/retry', documents.retry);

router.get('/api/pages/:id/image', pages.image);
router.put('/api/pages/:id/calibration', pages.setCalibration);
router.get('/api/pages/:id/shapes', shapes.list);
router.post('/api/pages/:id/shapes', shapes.create);

router.patch('/api/shapes/:id', shapes.rename);
router.delete('/api/shapes/:id', shapes.remove);

router.get('/api/events', events.stream);

router.post('/mcp', handleMcpRequest);
router.all('/mcp', (_req, res) => {
  res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Use POST' }, id: null });
});
