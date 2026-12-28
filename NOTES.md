# Notes

How the canvas stays fast, answers to the questions in the brief, and what I would do next. Setup and structure are in [README.md](README.md).

## Canvas performance

The goal: smooth pan and zoom on a 6000 × 4000 px page with hundreds of shapes.

1. **Zoom and pan don't go through React.** `canvas/viewport.ts` sets the scale and position directly on the Konva stage. Wheel events are added up and applied once per animation frame. Zooming re-renders no shapes.
2. **One shape changing re-renders one shape.**
   - Shapes are stored by id (`shapes[id]` plus a `shapeIds` list).
   - `ShapeNode` is wrapped in `memo` and selects only `shapes[id]`, so renaming one shape re-renders one node.
   - Our own change comes back over SSE. If it matches what we already have, the old object is kept, so nothing re-renders.
3. **Moving the mouse while drawing doesn't go through React.** The dashed line to the mouse and its live value are changed directly on the Konva nodes (`DraftLayer.tsx`).
4. **Four layers.** The page image, the shapes, the scale line and the shape being drawn are separate canvases, so drawing a shape never redraws the 24-megapixel image.
5. **Hit-testing only when needed.** For mouse hit-testing, Konva draws every shape a second time on a hidden canvas and reads it on every mouse move. The shapes layer only listens in the Select tool, and not while you zoom or pan.
   - I measured this: with 300 shapes, zoom and pan in the Select tool ran at about 30 fps before the change and 45 fps after, the same as with hit-testing off.
   - That was in headless Edge without a GPU. A normal browser is faster.
6. **Labels stay the same size on screen.** On each zoom change, one `stage.find('.fixed-size')` pass scales them by 1/zoom.
7. **The image is decoded off the main thread** with `createImageBitmap`. It is freed when you leave the page.
8. **Pixel ratio capped at 2.** A 3× screen would otherwise draw 2.25 times as many pixels as at 2×.

**Next steps:**
- show a small preview while the full page loads
- tiles for very large sheets
- for thousands of shapes, one custom Konva shape that draws them all, plus a spatial index for hit-testing

## Parallel processing

### Measured on this laptop (4 cores)

| Test | Result |
|---|---|
| 60-page PDF + four 2-page PDFs + an image + a broken PDF, uploaded together, 2 workers | Image ready at once. Broken PDF failed in 1 s ("Not a readable PDF", no retries). The 2-page PDFs were done at 5–7 s, the 60-page PDF at 51.5 s. Each worker rendered 34 pages, every page once |
| Same 60-page PDF, 4 workers | 28.2 s, 15 pages per worker |
| `docker kill` one of 2 workers mid-run | All 60 pages done. The page it was rendering was picked up by the other worker (attempt 2). No duplicates |
| Scale from 4 workers down to 2 mid-run | All 60 pages done with 1 attempt each. The stopped workers finished their page first |
| Hide the PDF file mid-run so pages really fail, then put it back and press "Retry failed" | 49 pages failed, document "partial". The retry re-queued just those 49, and all 60 ended done |
| psfa.pdf (the 333-page test PDF), 4 workers | 333 pages in 10.6 min, all done on the first attempt. That is one page every 1.9 s; each page is about 7.7 s of work for one worker. The old version took 16.2 min with 2 workers |

### A 500-page PDF and four 2-page PDFs uploaded together

1. The upload returns 202 at once. Each file gets a `prepare` job.
2. The prepare job has no priority. BullMQ runs those before prioritized jobs, so all five PDFs are split into page jobs within a second or two.
3. Each page job has `priority = page number`, and lower numbers run first. The order is therefore page 1 of all five PDFs, then page 2 of all five, then pages 3–500 of the big one.
4. So the four small PDFs are done after the first 10 page jobs, and the big one keeps going.

A PDF uploaded later also gets its page 1 rendered before page 300 of the big one.

The limit: this is fair between documents, not between customers. One customer uploading 50 PDFs would still go ahead of another customer's page 2. For that I would use BullMQ Pro groups (round robin per customer) or a per-customer limit.

### A worker stops halfway through a page

- **Graceful stop** (deploy, scale down, `docker stop`): Docker sends SIGTERM. The worker calls `worker.close()`, which takes no new jobs and finishes the current page. Compose waits up to 30 s.
- **Crash** (killed, out of memory, the machine dies):
  1. While a job runs, BullMQ renews its lock in Redis every few seconds.
  2. When the worker dies, the lock runs out after 15 s.
  3. Another worker's stalled-job check puts the job back in the queue, and that worker renders the page.
  4. A page that crashes workers twice (`maxStalledCount: 2`) is marked failed instead of crashing them forever.

Nothing is lost or done twice:
- **Files:** `pdftoppm` writes to a temp file, which is then renamed into place. A rename is atomic, so a page image is either complete or not there. Old temp files are cleaned up when a worker starts.
- **Database:** the done update has `WHERE status <> 'done'`. If two workers finish the same page, the second update changes nothing.
- **Progress:** pages done is recounted from the page rows under a row lock (`SELECT … FOR UPDATE`), never incremented, so a page can't be counted twice.
- **Queue:** job ids are fixed (`render-<pageId>`). Adding a job that already exists does nothing.

### How many workers per machine

`pdftoppm` is CPU-bound and uses one core per page, so:
- **Workers:** about one per CPU core, minus one for the system. On this 4-core laptop, 2 workers did 1.3 pages/s and 4 workers 2.1 pages/s (1.6× faster).
- **Memory:** check RAM ÷ the memory of the heaviest page. Compose limits each worker to 1 GB.
- **Containers, not concurrency:** I run many containers with one page each, rather than one container doing several pages at once. A page that uses too much memory then only kills its own render, and scaling is just a container count.

### Scaling down to zero

Workers hold no state, and the queue length says how much work is waiting, so they can scale on that.
- **Kubernetes:** KEDA with `minReplicaCount: 0`, scaling on the number of waiting jobs.
- **AWS ECS:** the same number as a CloudWatch metric.
- **Scaling down is safe:** SIGTERM lets the page finish, and a crash is covered by stalled-job recovery.
- **The cost:** the first page after idle waits for a container to start. Keep one worker running during working hours.

## MCP

### Tool, resource or prompt

- **Tool:** the model decides to call it, with arguments, and it can change data. All four of mine are tools.
- **Resource:** read-only data with a URI that the user or app attaches. The model doesn't fetch it on its own. A page image could be one.
- **Prompt:** a template the user picks, like a slash command. For example "make a takeoff report for this page".

### Transport and sign-in for a hosted app

- **Transport:** Streamable HTTP. stdio means the client starts the server as a local program, which doesn't fit a web product.
- **Stateless:** a new server object per request. Any API instance can answer any request, with no sticky sessions.
- **Sign-in:** OAuth 2.1 as in the MCP authorization spec.
  1. A request without a token gets 401, with a link to the company's login server.
  2. The client signs the user in through the browser with their normal company login (with PKCE).
  3. The client gets a short-lived token for this server, with scopes such as `takeoff:read` and `takeoff:write`.
  4. The server checks the token on every request and takes the user and company from it.

In this repo the static token check in `handleMcpRequest` is the place where that would go.

### Keeping one company's AI client away from another company's data

This version has one shared workspace. To support companies I would:
1. Add a `company_id` column to `documents`, `pages` and `shapes`.
2. Take the company only from the verified token, never from tool input. A prompt-injected model then can't ask for another company's data.
3. Pass the company to every service function, and filter every query by it. REST and MCP use the same services, so there is one place to get it right. An id from another company returns "not found".
4. Add Postgres Row-Level Security as a second guard, so a forgotten `WHERE` returns nothing.
5. Filter live events by company, and prefix stored files with the company id.
6. Write tests that use one company's token with another company's ids.

### A very large response (for example 2 MB of shapes)

A big response fills the model's context and makes it slower and less accurate. Better to answer small by default:
- return labels and values without the points unless asked (`includePoints`)
- page through long lists (`limit` and a cursor), and include totals so the model doesn't need every row
- filters by type, label or area of the page
- for really big data, return a download link (CSV or GeoJSON) instead of the data

`get_page_shapes` returns everything today. Points and paging would be the first change.

### Stopping an AI client from deleting data by mistake

- **There is no delete tool.** An AI client can read and add, but can't remove anyone's work.
- **If delete were needed:**
  - mark the tool `destructiveHint: true`, so clients ask the user before calling it
  - give it its own OAuth scope that tokens don't have by default
  - have the server ask the user to confirm ("Delete 14 shapes on page 3?") through elicitation
  - limit how much one call can delete
  - soft delete with a restore tool
- **Every shape records who added it** (`source`: `user` or `mcp`), so the AI's shapes can be found and undone.

## Real-time collaboration

Part of it works already. Every create, rename and delete publishes an event, every open browser receives it over SSE, and the store updates the shape by id. Two people on the same page see each other's shapes appear, and AI-added shapes show up live.

Next:
1. **Presence:** WebSockets per page, sending cursors and selection (not stored).
2. **Conflicts:** a `version` column on shapes, and reject an update if the version has changed.
3. **Real co-editing** (moving points, undo, offline): a CRDT such as Yjs. The backend would write the result back to the `shapes` table, so MCP and reports keep reading plain rows.

## With more time

- **Editing:** move points, undo/redo, a count tool (doors, outlets).
- **Calibration:**
  - read the printed scale (`3/16" = 1'-0"`) from the PDF text and suggest it
  - more than one scale per page
- **Tests:** API tests against a real Postgres, worker tests that run a job twice, browser tests in CI.
- **Production:**
  - login
  - S3 storage
  - the API in Docker
  - metrics (queue length, render time, failures)

## Problems I ran into

- **Konva's double-click finished areas too early.** Konva fires `dblclick` for any two clicks within 400 ms, even far apart, so clicking corners quickly ended the shape. The fix checks that both clicks were at the same spot (`onDblClick` in `Canvas.tsx`).
- **Broken PDFs were retried for nothing.** `pdfinfo` exit codes 1 and 3 (can't read, password) now throw `UnrecoverableError`, which BullMQ doesn't retry.
- **Feet and inches.** Drawings print dimensions like `23'-1 3/4"`. The scale input first only took plain numbers, so I added fractions and the feet-inch format, with tests.
- **Zoom was slower in the Select tool.** The cause was hit-testing on every frame (see above).
- **A killed worker left temp files.** These are now removed when a worker starts.

## How I used AI

I built this with Claude Code, an AI coding assistant, which the brief allows. I used it to plan the design, write the code, and write and run the test scripts. I chose the stack and the scope, had the first version rewritten into a simpler structure that I can explain and maintain, and checked the results myself in the browser and with the company's test PDFs.
