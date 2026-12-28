import type { DocumentInfo, DocumentStatus, PageInfo } from '@shared/types';
import type pg from 'pg';
import sharp from 'sharp';
import { query, queryOne, transaction } from '../db';
import { addPrepareJob, addRenderJobs, prepareJobId, publish, removeFailedJob, renderJobId } from '../queue';
import { HttpError } from '../utils/httpError';

// Columns renamed to camelCase, so a row is already a DocumentInfo / PageInfo.
export const DOCUMENT_COLUMNS = `id, name, kind, status, page_count AS "pageCount",
  pages_done AS "pagesDone", pages_failed AS "pagesFailed", error`;
export const PAGE_COLUMNS = `id, document_id AS "documentId", page_number AS "pageNumber", status,
  attempts, error, worker_id AS "workerId", width, height, calibration`;

export function listDocuments(): Promise<DocumentInfo[]> {
  return query<DocumentInfo>(`SELECT ${DOCUMENT_COLUMNS} FROM documents ORDER BY created_at DESC LIMIT 200`);
}

export async function getDocument(id: string): Promise<{ document: DocumentInfo; pages: PageInfo[] }> {
  const document = await queryOne<DocumentInfo>(`SELECT ${DOCUMENT_COLUMNS} FROM documents WHERE id = $1`, [id]);
  if (!document) throw new HttpError(404, 'Document not found');
  const pages = await query<PageInfo>(`SELECT ${PAGE_COLUMNS} FROM pages WHERE document_id = $1 ORDER BY page_number`, [id]);
  return { document, pages };
}

/** A PDF is saved and queued. A worker counts its pages and renders them in the background. */
export async function addPdf(id: string, name: string, filePath: string): Promise<DocumentInfo> {
  const document = await queryOne<DocumentInfo>(
    `INSERT INTO documents (id, name, kind, file_path) VALUES ($1, $2, 'pdf', $3) RETURNING ${DOCUMENT_COLUMNS}`,
    [id, name, filePath],
  );
  await addPrepareJob(id);
  await publish({ type: 'document', document: document! });
  return document!;
}

/** A PNG or JPEG is already an image: it becomes a one-page document that is ready at once. */
export async function addImage(id: string, name: string, filePath: string, fullPath: string): Promise<DocumentInfo> {
  const info = await sharp(fullPath)
    .metadata()
    .catch(() => null);
  if (!info || (info.format !== 'png' && info.format !== 'jpeg')) throw new HttpError(400, 'Not a readable PNG or JPEG image');
  // autoOrient = the size after applying the photo's rotation flag, which is how the browser shows it
  const { width, height } = info.autoOrient;

  const document = await transaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO documents (id, name, kind, status, file_path, page_count, pages_done)
       VALUES ($1, $2, 'image', 'done', $3, 1, 1) RETURNING ${DOCUMENT_COLUMNS}`,
      [id, name, filePath],
    );
    await client.query(
      `INSERT INTO pages (document_id, page_number, status, image_path, width, height) VALUES ($1, 1, 'done', $2, $3, $4)`,
      [id, filePath, width, height],
    );
    return rows[0] as DocumentInfo;
  });
  await publish({ type: 'document', document });
  return document;
}

/** Puts the failed pages of a document back in the queue. */
export async function retryFailedPages(id: string): Promise<{ requeued: number }> {
  const { document } = await getDocument(id);
  if (document.kind !== 'pdf') return { requeued: 0 };

  // The PDF could not even be opened: start again from the first job.
  if (document.pageCount === null) {
    await query(`UPDATE documents SET status = 'queued', error = NULL WHERE id = $1`, [id]);
    await removeFailedJob(prepareJobId(id));
    await addPrepareJob(id);
    await publishDocument(id);
    return { requeued: 1 };
  }

  const pages = await query<PageInfo>(
    `UPDATE pages SET status = 'queued', attempts = 0, error = NULL
     WHERE document_id = $1 AND status = 'failed' RETURNING ${PAGE_COLUMNS}`,
    [id],
  );
  for (const page of pages) await removeFailedJob(renderJobId(page.id));
  await addRenderJobs(id, pages);
  await transaction((client) => updateDocumentProgress(client, id));
  for (const page of pages) await publish({ type: 'page', page });
  await publishDocument(id);
  return { requeued: pages.length };
}

/**
 * Counts the done and failed pages and sets the document's status from them.
 * Counting (instead of adding 1) gives the right number even if a page was processed twice.
 * FOR UPDATE locks the document row, so two workers that finish pages at the same moment
 * update it one after the other instead of overwriting each other.
 */
export async function updateDocumentProgress(client: pg.PoolClient, documentId: string): Promise<void> {
  const { rows } = await client.query('SELECT page_count FROM documents WHERE id = $1 FOR UPDATE', [documentId]);
  const total: number | null = rows[0]?.page_count ?? null;
  if (total === null) return;

  const counts = await client.query(
    `SELECT count(*) FILTER (WHERE status = 'done')::int AS done,
            count(*) FILTER (WHERE status = 'failed')::int AS failed
     FROM pages WHERE document_id = $1`,
    [documentId],
  );
  const { done, failed } = counts.rows[0] as { done: number; failed: number };

  let status: DocumentStatus = 'processing';
  if (done === total) status = 'done';
  else if (done + failed === total) status = done === 0 ? 'failed' : 'partial';

  await client.query('UPDATE documents SET pages_done = $2, pages_failed = $3, status = $4 WHERE id = $1', [
    documentId,
    done,
    failed,
    status,
  ]);
}

/** Sends the document's latest state to every open browser. */
export async function publishDocument(id: string): Promise<void> {
  const document = await queryOne<DocumentInfo>(`SELECT ${DOCUMENT_COLUMNS} FROM documents WHERE id = $1`, [id]);
  if (document) await publish({ type: 'document', document });
}
