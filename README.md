# Blueprint Takeoff

A small quantity-takeoff tool. Upload construction drawings (PDF or image), set the scale from a dimension you know, and measure lengths and areas in real units. PDFs are rendered page by page by Docker workers, with live status. An AI client can read and add measurements through an MCP server.

## Quick start

You need **Node.js 22+** and **Docker Desktop** (running).

```bash
npm install
npm run dev
```

Then open **http://localhost:5173**.

`npm run dev` starts Postgres, Redis and 2 PDF workers in Docker, then runs the API and the web app on your machine.

| Command | What it does |
|---|---|
| `npm run dev` | Start everything |
| `npm run stop` | Stop the Docker containers (data is kept) |
| `npm run reset` | Stop and delete all data (database and files) |
| `npm test` | Unit tests for the measurement math |
| `npm run typecheck` | TypeScript check of backend and frontend |
| `docker compose up -d --scale worker=4` | Run 4 PDF workers instead of 2 |

Ports: web 5173, API 4000, Postgres 55432, Redis 56379.

## How to use it

1. **Upload:** drop PDFs or PNG/JPEG images on the left panel. Several files at once is fine. The first page opens as soon as it is rendered.
2. **Set the scale (C):** click both ends of a dimension printed on the drawing and type its length, e.g. `30'-0"` or `9.15 m`.
3. **Measure:**
   - **Length (L):** click points, then double-click or press Enter to finish.
   - **Area (A):** click the corners, then double-click, press Enter, or click the first point.
4. **Label and delete** shapes in the right panel. Totals are at the bottom.
5. **Move around:** scroll to zoom. To pan, hold Space and drag, or use the middle mouse button or the Pan tool. `0` fits the page.

Other keys:

| Key | Action |
|---|---|
| `V` | Select tool |
| `H` | Pan tool |
| `Esc` | Cancel the current drawing |
| `Backspace` | Remove the last point |
| `Delete` | Delete the selected shape |
| `Shift` (while drawing) | Keep lines at 0°, 45° or 90° |

## Project structure

```
backend/                     Node + Express API, and the PDF worker
  schema.sql                 database tables (created on startup)
  src/
    server.ts                Express app: routes + error handler
    worker.ts                PDF worker: counts pages, renders each page (runs in Docker)
    config.ts                settings (env variables with local defaults)
    db.ts                    Postgres connection + small query helpers
    queue.ts                 BullMQ queue + Redis pub/sub for live events
    routes/index.ts          every URL in one file
    controllers/             read the request, call a service, send the response
    services/                the actual logic and SQL (used by REST and MCP)
    mcp/mcpServer.ts         MCP tools for AI clients
    utils/                   pdf.ts (poppler commands), httpError.ts
  Dockerfile                 worker image (Node + poppler)
frontend/                    React + Vite app
  src/
    App.tsx                  layout, live updates, keyboard shortcuts
    store.ts                 all app state (Zustand) and the actions that change it
    api.ts                   calls to the backend
    canvas/                  the drawing: Canvas, ShapeNode, DraftLayer, viewport (zoom/pan)
    components/              Toolbar, DocumentsPanel, ShapesPanel, CalibrationDialog
shared/                      code used by both sides
  types.ts                   Document, Page, Shape, events
  measure.ts                 length, area, units, scale, parsing 12'-6"
  measure.test.ts            unit tests
docker-compose.yml           postgres, redis, worker (2 replicas)
```

## How it works

```
Browser ──REST──► Express API ──► Postgres  (documents, pages, shapes)
   ▲                 │
   │ SSE             ├─ add job ──► Redis queue ──► Workers (Docker, ×N) ──► pdftoppm ──► data/pages/*.png
   │                 │                                   │
   └──── live events ◄─────── Redis pub/sub ◄────────────┘
AI client ──MCP──► /mcp  (same services as REST)
```

- **Postgres is the source of truth.** Redis holds the job queue and passes live events.
- **One code path for writes.** REST controllers and MCP tools both call `services/`. A shape added by an AI is checked the same way as one drawn by hand, and shows up live on every open canvas.
- **Measurements are not stored.** Shapes are stored as points in page pixels. Lengths and areas are calculated from the points and the page scale when shown, so changing the scale updates every value.

### PDF processing

1. **Upload:** the API saves the file to disk, creates a `documents` row and adds a `prepare` job. It answers 202 right away.
2. **Prepare job:** `pdfinfo` counts the pages. The job inserts one `pages` row per page and adds one `render` job per page.
3. **Render job:** `pdftoppm` renders the page to a 6000 px PNG in a temp file, which is then renamed into place. The page is marked done, the document progress is recounted, and an event goes to the browser.

- **Parallel:** each page is its own job, so pages of all PDFs spread over all workers. Add workers with `--scale worker=4`.
- **Small files first:** `priority = page number`, so page 1 of every PDF renders before page 2 of any. Small PDFs finish quickly even next to a 300-page set.
- **Retries:** each page gets 3 attempts with backoff. A page that still fails is marked failed, and "Retry failed" in the UI queues only the failed pages again. Broken or password-protected PDFs fail at once, without retries.
- **Crash safety:** if a worker crashes, BullMQ gives its job to another worker. Three things stop a page from being lost or counted twice: fixed job ids, writing to a temp file and then renaming it, and `WHERE status <> 'done'` updates. Details are in [NOTES.md](NOTES.md).

## MCP server

The endpoint is `http://localhost:4000/mcp` (Streamable HTTP). Send the header `Authorization: Bearer dev-mcp-token`.

| Tool | What it does |
|---|---|
| `list_documents` | Uploaded drawings with status and page progress |
| `get_document` | A document's pages: id, status, size in pixels, scale |
| `get_page_shapes` | Shapes on a page with labels and measurements |
| `add_shape` | Add a labelled length or area. It appears live on the canvas |

There is no delete tool, on purpose: an AI mistake can add a shape but never remove someone's work.

**Connect with MCP Inspector:** run `npx @modelcontextprotocol/inspector`, choose Streamable HTTP, enter the URL `http://localhost:4000/mcp` and add the header `Authorization: Bearer dev-mcp-token`.

**Connect with Claude Code:**

```bash
claude mcp add --transport http blueprint http://localhost:4000/mcp --header "Authorization: Bearer dev-mcp-token"
```

**Connect with Cursor** (`.cursor/mcp.json`):

```json
{ "mcpServers": { "blueprint": { "url": "http://localhost:4000/mcp", "headers": { "Authorization": "Bearer dev-mcp-token" } } } }
```

Things to try: *"Which drawings are still processing?"*, *"What is measured on page 1 of my plan?"* or *"Add an area called Living Room on page 1 with corners …"*

## Tech choices

| Area | Choice | Why |
|---|---|---|
| Canvas | react-konva | Layers, hit detection and batched drawing built in |
| State | Zustand | Each component subscribes only to the data it uses, so a change to one shape re-renders only that shape. The canvas event handlers and live updates can read it outside React. Less code than Redux, and no Provider |
| API | Express | Well known and simple, which is enough at this size |
| Database | Postgres with plain SQL (`pg`) | Easy to read and explain. JSONB holds points and the scale |
| Queue | BullMQ + Redis | Retries, backoff, priorities and recovery of jobs from crashed workers are built in |
| PDF rendering | poppler (`pdfinfo`, `pdftoppm`) | Fast and native. One process per page, so a bad page can't crash the worker |
| MCP | Official TypeScript SDK | Streamable HTTP, stateless |

## Tested

- **Unit tests** (`npm test`, 21 tests) cover:
  - lengths, and areas in any corner order, including concave shapes
  - scale and unit conversion
  - feet-and-inches input such as `23'-1 3/4"`
- **Browser run on the sample plan.** The scale was set on the printed 30'-0" dimension. The 30' × 20' room then measured 598.5 ft² and a 45 ft wall run measured 44.8 ft. The clicks were at 16% zoom, where one screen pixel is about 0.15 ft, so the difference is click precision; the math itself is exact.
- **Pipeline runs** (details in NOTES.md):
  - 5 PDFs uploaded at once
  - a worker killed mid-run
  - workers scaled down mid-run
  - forced page failures, then retry
  - the 333-page test PDF

## Limitations

- **No login:** MCP uses one fixed token, and everyone shares one workspace with no separate companies. Adding login and a company id to every table would fix that.
- **Local files:** uploads and pages are on local disk, shared with the workers through a Docker volume. Production would use object storage such as S3.
- **Limited editing:** shapes can be labelled and deleted, but not moved or edited, and there is no undo.
- **One scale per page:** a sheet with details at different scales would need one per region.
- **One image per page:** each page is a single 6000 px image. Much larger sheets would need tiles.
- **Live events aren't stored:** a browser that reconnects reloads its data instead.
