import type { Shape } from '@shared/types';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { query, queryOne } from '../db';
import { publish } from '../queue';
import { HttpError } from '../utils/httpError';
import { getPage } from './page.service';

const SHAPE_COLUMNS = `id, page_id AS "pageId", type, points, label, color, source`;
const COLORS = ['#1e88e5', '#e53935', '#43a047', '#fb8c00', '#8e24aa', '#00897b'];

const point = z.object({ x: z.number(), y: z.number() });
const newShapeSchema = z
  .object({
    id: z.uuid().optional(), // the browser makes the id, so it can show the shape before the server answers
    type: z.enum(['length', 'area']),
    points: z.array(point).min(2).max(5000),
    label: z.string().trim().max(200).default(''),
    color: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .optional(),
  })
  .refine((shape) => shape.type === 'length' || shape.points.length >= 3, 'An area needs at least 3 points');

export function listShapes(pageId: string): Promise<Shape[]> {
  return query<Shape>(`SELECT ${SHAPE_COLUMNS} FROM shapes WHERE page_id = $1 ORDER BY created_at`, [pageId]);
}

/**
 * The only way a shape gets saved. The canvas (REST) and the AI client (MCP) both call this,
 * so both are checked the same way and both show up live on every open canvas.
 */
export async function createShape(pageId: string, input: unknown, source: 'user' | 'mcp'): Promise<Shape> {
  const data = newShapeSchema.parse(input);
  const page = await getPage(pageId);
  if (page.status !== 'done' || !page.width || !page.height) throw new HttpError(400, 'This page is not rendered yet');
  const { width, height } = page;
  const outside = data.points.find((p) => p.x < 0 || p.y < 0 || p.x > width || p.y > height);
  if (outside) {
    throw new HttpError(400, `Point (${outside.x}, ${outside.y}) is outside the page. The page is ${width} x ${height} px.`);
  }

  const count = await queryOne<{ n: number }>('SELECT count(*)::int AS n FROM shapes WHERE page_id = $1', [pageId]);
  const shape = await queryOne<Shape>(
    `INSERT INTO shapes (id, page_id, type, points, label, color, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${SHAPE_COLUMNS}`,
    [
      data.id ?? randomUUID(),
      pageId,
      data.type,
      JSON.stringify(data.points),
      data.label,
      data.color ?? COLORS[count!.n % COLORS.length],
      source,
    ],
  );
  await publish({ type: 'shape-saved', shape: shape! });
  return shape!;
}

export async function renameShape(id: string, input: unknown): Promise<Shape> {
  const { label } = z.object({ label: z.string().trim().max(200) }).parse(input);
  const shape = await queryOne<Shape>(`UPDATE shapes SET label = $2 WHERE id = $1 RETURNING ${SHAPE_COLUMNS}`, [id, label]);
  if (!shape) throw new HttpError(404, 'Shape not found');
  await publish({ type: 'shape-saved', shape });
  return shape;
}

export async function deleteShape(id: string): Promise<void> {
  const deleted = await queryOne<{ pageId: string }>(`DELETE FROM shapes WHERE id = $1 RETURNING page_id AS "pageId"`, [id]);
  if (!deleted) throw new HttpError(404, 'Shape not found');
  await publish({ type: 'shape-deleted', shapeId: id, pageId: deleted.pageId });
}
