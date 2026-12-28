// The PDF worker. Runs in Docker (see backend/Dockerfile); start more with
//   docker compose up -d --scale worker=4

import type { PageInfo } from '@shared/types';
import { UnrecoverableError, Worker, type Job } from 'bullmq';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { config } from './config';
import { queryOne, transaction } from './db';
import { addRenderJobs, publish, redis } from './queue';
import { PAGE_COLUMNS, publishDocument, updateDocumentProgress } from './services/document.service';
import { countPages, renderPageToPng } from './utils/pdf';

const workerId = os.hostname(); // inside Docker this is the container id

type PrepareJob = Job<{ documentId: string }>;
type RenderJob = Job<{ documentId: string; pageId: string; pageNumber: number }>;

/** Job 1: count the pages, create one row per page and queue one render job per page. */
async function prepareDocument(job: PrepareJob) {
  const { documentId } = job.data;
  const doc = await queryOne<{ file_path: string }>('SELECT file_path FROM documents WHERE id = $1', [documentId]);
  if (!doc) return;

  try {
    const pageCount = await countPages(path.join(config.dataDir, doc.file_path));
    const pages = await transaction(async (client) => {
      // generate_series makes the numbers 1..pageCount. If this job runs a second time,
      // ON CONFLICT DO NOTHING keeps the pages that already exist.
      await client.query(
        `INSERT INTO pages (document_id, page_number) SELECT $1, n FROM generate_series(1, $2::int) AS n
         ON CONFLICT (document_id, page_number) DO NOTHING`,
        [documentId, pageCount],
      );
      await client.query(`UPDATE documents SET page_count = $2, status = 'processing', error = NULL WHERE id = $1`, [
        documentId,
        pageCount,
      ]);
      const { rows } = await client.query(
        `SELECT ${PAGE_COLUMNS} FROM pages WHERE document_id = $1 AND status NOT IN ('done', 'failed')`,
        [documentId],
      );
      return rows as PageInfo[];
    });
    await addRenderJobs(documentId, pages);
    await publishDocument(documentId);
  } catch (err) {
    if (isLastAttempt(job, err)) {
      await queryOne(`UPDATE documents SET status = 'failed', error = $2 WHERE id = $1`, [documentId, (err as Error).message]);
      await publishDocument(documentId);
    }
    throw err;
  }
}

/**
 * Job 2: render one page to a PNG.
 *
 * If a worker dies in the middle, BullMQ notices (the job's lock is no longer renewed) and
 * gives the job to another worker. So the same page can be rendered twice. That is safe:
 *  - a page that is already "done" is skipped,
 *  - the PNG is written to a temp file and then renamed, so nobody ever sees half an image,
 *  - the final UPDATE only runs if the page is not "done" yet.
 */
async function renderPage(job: RenderJob) {
  const { documentId, pageId, pageNumber } = job.data;
  const page = await queryOne<PageInfo>(
    `UPDATE pages SET status = 'processing', attempts = attempts + 1, worker_id = $2, error = NULL
     WHERE id = $1 AND status <> 'done' RETURNING ${PAGE_COLUMNS}`,
    [pageId, workerId],
  );
  if (!page) return; // already rendered
  await publish({ type: 'page', page });

  const tempBase = path.join(config.dataDir, 'tmp', `${pageId}-${Date.now()}`);
  try {
    const doc = await queryOne<{ file_path: string }>('SELECT file_path FROM documents WHERE id = $1', [documentId]);
    if (!doc) throw new UnrecoverableError('The document was deleted');

    const tempFile = await renderPageToPng(path.join(config.dataDir, doc.file_path), pageNumber, tempBase, config.renderLongSide);
    const { width, height } = await sharp(tempFile).metadata();
    const imagePath = `pages/${documentId}/${pageNumber}.png`;
    await mkdir(path.join(config.dataDir, 'pages', documentId), { recursive: true });
    await rename(tempFile, path.join(config.dataDir, imagePath));

    const done = await transaction(async (client) => {
      const { rows } = await client.query(
        `UPDATE pages SET status = 'done', image_path = $2, width = $3, height = $4, error = NULL
         WHERE id = $1 AND status <> 'done' RETURNING ${PAGE_COLUMNS}`,
        [pageId, imagePath, width, height],
      );
      await updateDocumentProgress(client, documentId);
      return rows[0] as PageInfo | undefined;
    });
    if (done) await publish({ type: 'page', page: done });
    await publishDocument(documentId);
    console.log(`page ${pageNumber} of ${documentId} rendered by ${workerId}`);
  } catch (err) {
    await rm(`${tempBase}.png`, { force: true });
    const status = isLastAttempt(job, err) ? 'failed' : 'retrying';
    await markPage(documentId, pageId, status, (err as Error).message);
    throw err; // BullMQ retries the job, unless this was the last attempt
  }
}

async function markPage(documentId: string, pageId: string, status: 'retrying' | 'failed', error: string) {
  const page = await transaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE pages SET status = $2, error = $3 WHERE id = $1 AND status NOT IN ('done', $2) RETURNING ${PAGE_COLUMNS}`,
      [pageId, status, error],
    );
    if (rows[0]) await updateDocumentProgress(client, documentId);
    return rows[0] as PageInfo | undefined;
  });
  if (page) {
    await publish({ type: 'page', page });
    await publishDocument(documentId);
  }
}

/** attemptsMade counts the earlier failed runs, so this run is attempt number attemptsMade + 1. */
function isLastAttempt(job: Job, err: unknown) {
  return err instanceof UnrecoverableError || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
}

// A worker that was killed mid-render leaves its half-written temp file behind. Remove old ones
// (renders time out after 5 minutes, so a file older than 10 minutes is never in use).
const tmpDir = path.join(config.dataDir, 'tmp');
await mkdir(tmpDir, { recursive: true });
for (const name of await readdir(tmpDir)) {
  const file = path.join(tmpDir, name);
  if (Date.now() - (await stat(file)).mtimeMs > 10 * 60_000) await rm(file, { force: true });
}

const worker = new Worker('pdf', (job) => (job.name === 'prepare' ? prepareDocument(job) : renderPage(job)), {
  connection: redis,
  concurrency: config.workerConcurrency,
  // While a job runs, the worker renews its lock every few seconds. If the worker dies,
  // the lock runs out and another worker takes the job (after about 15-30 seconds).
  lockDuration: 15_000,
  stalledInterval: 15_000,
  // A page that has crashed a worker twice is marked failed instead of crashing them forever.
  maxStalledCount: 2,
});

// When a job fails because it crashed workers too often, our catch block never ran.
worker.on('failed', async (job, err) => {
  if (job?.name === 'render' && (await job.getState()) === 'failed') {
    await markPage(job.data.documentId, job.data.pageId, 'failed', err.message);
  }
});

console.log(`worker ${workerId} ready`);

// "docker compose stop" sends SIGTERM: finish the current page, then exit.
process.on('SIGTERM', async () => {
  await worker.close();
  process.exit(0);
});
