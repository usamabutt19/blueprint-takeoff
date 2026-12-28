# Notes

How the PDF processing works, how the canvas stays fast, and what I would do next. Setup and structure are in [README.md](README.md).

## PDF processing

### How it works

1. The upload saves each file, adds a `prepare` job to the queue and replies at once.
2. The `prepare` job reads the page count and adds one `render` job per page.
3. Workers take jobs one at a time and render each page to a PNG with `pdftoppm`.
4. When a page is done, the worker sends an event through Redis, and the API passes it to the browser, so progress updates live.

**Why separate workers:** rendering runs in its own containers, not inside the API. A crash or a memory spike only stops that worker, not uploads or the canvas, and `docker compose up --scale worker=4` adds more workers without code changes.

**Why Redis (BullMQ):** it is the shared queue that the API and every worker can reach. It has retries, priorities and recovery from crashed workers built in. Postgres could also be a queue (`SKIP LOCKED`), but I would have to write all of that myself. Postgres keeps the real data: documents, pages and shapes.

### Measured on this laptop (4 cores)

| Test | Result |
|---|---|
| 60-page PDF + four 2-page PDFs, 2 workers | 2-page PDFs done in 5–7 s, the 60-page PDF in 51.5 s |
| Same 60-page PDF, 4 workers | 28.2 s |
| `docker kill` one worker mid-run | All 60 pages done. Another worker picked up the killed worker's page |
| psfa.pdf (333 pages), 4 workers | 10.6 min, no failures |

### A 500-page PDF and four 2-page PDFs uploaded together

Each page job has `priority = page number`, and lower numbers run first. So page 1 of all five PDFs renders first, then page 2 of all five, and then the rest of the big one. The small PDFs finish after the first 10 pages.

### A worker stops halfway through a page

- **Stopped normally** (`docker stop`, scale down): the worker finishes its current page before it exits.
- **Crashed:** a running job holds a lock in Redis that the worker keeps renewing. When the worker dies, the lock runs out after 15 s and another worker renders the page again.
- **No half files or double counting:** the page is written to a temp file and then renamed, and the database only marks a page done once.

### How many workers per machine

Rendering uses one CPU core per page, so about one worker per core, minus one. On this laptop 2 workers did 1.3 pages/s and 4 workers 2.1 pages/s. Each worker is limited to 1 GB of memory.

### Scaling down to zero

Workers keep no state, so they can scale on the number of waiting jobs, for example with KEDA on Kubernetes. The cost is a short wait for the first page after idle while a worker starts.

## Canvas performance

- **Zoom and pan skip React.** They change the Konva stage directly, so no shapes re-render.
- **Changing one shape re-renders only that shape.** Each shape component reads only its own data from the store.
- **Separate layers** for the image, the shapes and the shape being drawn, so drawing never redraws the large image.
- **Hit-testing only in the Select tool,** and not while zooming. This took zoom from about 30 to 45 fps with 300 shapes.

## MCP

- **Tools** because the AI decides when to call them and passes arguments. Resources are read-only data the user attaches; prompts are templates the user picks.
- **HTTP transport,** because a hosted app can't be started as a local program (stdio). Users would sign in with OAuth, and the token decides which company's data they see.
- **No delete tool,** so an AI client can't remove anyone's work.
- **Large responses:** return a summary and page through results instead of sending everything at once.

## Real-time collaboration

Partly there: every shape change is sent to all open browsers over SSE, so people on the same page see each other's shapes appear. Next would be live cursors over WebSockets, and a CRDT such as Yjs for editing the same shape together.

## With more time

- Move points, undo/redo, and a count tool (doors, outlets).
- Read the printed scale from the PDF and suggest it.
- Login and separate workspaces per company.
- Store files in S3 and run the API in Docker.

## How I used AI

I built this with Claude Code, an AI coding assistant, which the brief allows. I used it to plan the design, write the code, and write and run the test scripts. I chose the stack and the scope, had the first version rewritten into a simpler structure that I can explain and maintain, and checked the results myself in the browser and with the company's test PDFs.
