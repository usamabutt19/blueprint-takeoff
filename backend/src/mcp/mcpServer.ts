import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { measureShape } from '@shared/measure';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { config } from '../config';
import { getDocument, listDocuments } from '../services/document.service';
import { getPage } from '../services/page.service';
import { createShape, listShapes } from '../services/shape.service';

// MCP lets an AI client (Claude, Cursor, MCP Inspector) use the app through "tools".
// Each tool calls the same services as the REST API. There is no delete tool on purpose:
// a mistake by the AI can add a shape, but never remove the user's work.

/** Tool results are text. JSON is easy for the model to read. */
function reply(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] };
}

function createMcpServer() {
  const server = new McpServer({ name: 'blueprint-takeoff', version: '1.0.0' });

  server.registerTool(
    'list_documents',
    {
      description: 'List the uploaded drawings (PDFs and images) with their processing status and page progress.',
      annotations: { readOnlyHint: true },
    },
    async () => reply(await listDocuments()),
  );

  server.registerTool(
    'get_document',
    {
      description: 'Get the pages of a document: page id, status, size in pixels and whether the scale is set.',
      inputSchema: { documentId: z.uuid() },
      annotations: { readOnlyHint: true },
    },
    async ({ documentId }) => {
      const { document, pages } = await getDocument(documentId);
      return reply({
        document,
        pages: pages.map((p) => ({
          pageId: p.id,
          pageNumber: p.pageNumber,
          status: p.status,
          width: p.width,
          height: p.height,
          scale: p.calibration?.label ?? null,
        })),
      });
    },
  );

  server.registerTool(
    'get_page_shapes',
    {
      description:
        'Read the shapes on a page with their labels and measurements. Values are in ft/m once the page has a scale, otherwise in pixels.',
      inputSchema: { pageId: z.uuid() },
      annotations: { readOnlyHint: true },
    },
    async ({ pageId }) => {
      const page = await getPage(pageId);
      const shapes = await listShapes(pageId);
      return reply({
        pageNumber: page.pageNumber,
        scale: page.calibration?.label ?? 'not set',
        shapes: shapes.map((s) => ({
          id: s.id,
          label: s.label,
          type: s.type,
          measurement: measureShape(s.type, s.points, page.calibration).text,
          addedBy: s.source,
          points: s.points,
        })),
      });
    },
  );

  server.registerTool(
    'add_shape',
    {
      description:
        'Add a labeled measurement to a page. It appears on the canvas straight away. ' +
        'Points are pixels of the full page image (see get_document for width/height), origin top-left. ' +
        'type "length" = a line (2+ points), type "area" = a closed outline (3+ points).',
      inputSchema: {
        pageId: z.uuid(),
        type: z.enum(['length', 'area']),
        label: z.string().min(1).describe('e.g. "Living room" or "North wall"'),
        points: z.array(z.object({ x: z.number(), y: z.number() })).min(2),
      },
    },
    async ({ pageId, type, label, points }) => {
      try {
        const shape = await createShape(pageId, { type, label, points }, 'mcp');
        const page = await getPage(pageId);
        return reply({ added: shape.label, id: shape.id, measurement: measureShape(shape.type, shape.points, page.calibration).text });
      } catch (err) {
        // Say in plain words what was wrong, so the model can fix its input and try again.
        const message = err instanceof z.ZodError ? z.prettifyError(err) : err instanceof Error ? err.message : String(err);
        return { content: [{ type: 'text' as const, text: message }], isError: true };
      }
    },
  );

  return server;
}

/** POST /mcp. Stateless: a new server per request, so nothing is kept in memory between calls. */
export async function handleMcpRequest(req: Request, res: Response) {
  if (req.headers.authorization !== `Bearer ${config.mcpToken}`) {
    res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Missing or wrong bearer token' }, id: null });
    return;
  }
  const server = createMcpServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}
