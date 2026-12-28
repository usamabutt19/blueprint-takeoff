import { createCalibration } from '@shared/measure';
import { LENGTH_UNITS, type PageInfo } from '@shared/types';
import path from 'node:path';
import { z } from 'zod';
import { config } from '../config';
import { queryOne } from '../db';
import { publish } from '../queue';
import { HttpError } from '../utils/httpError';
import { PAGE_COLUMNS } from './document.service';

const point = z.object({ x: z.number(), y: z.number() });
const calibrationSchema = z.object({
  p1: point,
  p2: point,
  realDistance: z.number().positive(),
  unit: z.enum(LENGTH_UNITS),
  label: z.string().trim().min(1).max(50),
});

export async function getPage(id: string): Promise<PageInfo> {
  const page = await queryOne<PageInfo>(`SELECT ${PAGE_COLUMNS} FROM pages WHERE id = $1`, [id]);
  if (!page) throw new HttpError(404, 'Page not found');
  return page;
}

/** Full path of the rendered page image on disk. */
export async function getPageImagePath(id: string): Promise<string> {
  const row = await queryOne<{ image_path: string | null }>(`SELECT image_path FROM pages WHERE id = $1 AND status = 'done'`, [id]);
  if (!row?.image_path) throw new HttpError(404, 'Page image is not ready');
  return path.join(config.dataDir, row.image_path);
}

/** Saves the page's scale. Every measurement on the page is recalculated from it. */
export async function setCalibration(pageId: string, input: unknown): Promise<PageInfo> {
  const data = calibrationSchema.parse(input);
  let calibration;
  try {
    calibration = createCalibration(data.p1, data.p2, data.realDistance, data.unit, data.label);
  } catch (err) {
    throw new HttpError(400, (err as Error).message);
  }
  const page = await queryOne<PageInfo>(`UPDATE pages SET calibration = $2 WHERE id = $1 RETURNING ${PAGE_COLUMNS}`, [
    pageId,
    JSON.stringify(calibration),
  ]);
  if (!page) throw new HttpError(404, 'Page not found');
  await publish({ type: 'page', page });
  return page;
}
