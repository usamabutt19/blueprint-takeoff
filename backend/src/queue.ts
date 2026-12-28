import type { ServerEvent } from '@shared/types';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { config } from './config';

// BullMQ needs maxRetriesPerRequest: null on the connections it uses.
export const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: null });

export const pdfQueue = new Queue('pdf', {
  connection: redis,
  defaultJobOptions: {
    attempts: 3, // a failing page is tried up to 3 times
    backoff: { type: 'exponential', delay: 2000 }, // waits 2 s, then 4 s
    removeOnComplete: true, // Postgres keeps the result, Redis doesn't need to
    removeOnFail: 1000, // keep the last 1000 failed jobs, so the worker can check a job's final state
  },
});

// Fixed job ids: adding a job whose id is already in the queue does nothing,
// so the same page can't be queued twice.
export const prepareJobId = (documentId: string) => `prepare-${documentId}`;
export const renderJobId = (pageId: string) => `render-${pageId}`;

/** Job 1 of a PDF: count its pages. */
export function addPrepareJob(documentId: string) {
  return pdfQueue.add('prepare', { documentId }, { jobId: prepareJobId(documentId) });
}

/**
 * Job 2: one render job per page.
 * priority = page number, so page 1 of every PDF is rendered before any page 2.
 * Small PDFs finish early even when a 500-page PDF was uploaded at the same time.
 */
export function addRenderJobs(documentId: string, pages: { id: string; pageNumber: number }[]) {
  return pdfQueue.addBulk(
    pages.map((page) => ({
      name: 'render',
      data: { documentId, pageId: page.id, pageNumber: page.pageNumber },
      opts: { jobId: renderJobId(page.id), priority: page.pageNumber },
    })),
  );
}

/** A failed job keeps its id. Remove it before retrying, so the id is free again. */
export async function removeFailedJob(jobId: string) {
  const job = await pdfQueue.getJob(jobId);
  if (job && (await job.isFailed())) await job.remove();
}

// ---------- live events ----------
// Workers and the API publish to one Redis channel. The API forwards every event to the
// browsers (see event.controller.ts), so a page finished by a worker shows up immediately.

const CHANNEL = 'events';

export async function publish(event: ServerEvent): Promise<void> {
  await redis.publish(CHANNEL, JSON.stringify(event)).catch((err) => console.error('publish failed', err));
}

export function subscribe(onEvent: (event: ServerEvent) => void): void {
  // A connection in subscribe mode can't run other commands, so it needs its own.
  const subscriber = new Redis(config.redisUrl);
  void subscriber.subscribe(CHANNEL);
  subscriber.on('message', (_channel, message: string) => onEvent(JSON.parse(message) as ServerEvent));
}
