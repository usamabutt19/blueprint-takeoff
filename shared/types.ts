// Types used by both the backend and the frontend.

export interface Point {
  x: number;
  y: number;
}

export type ShapeType = 'length' | 'area';

export const LENGTH_UNITS = ['m', 'cm', 'mm', 'ft', 'in'] as const;
export type LengthUnit = (typeof LENGTH_UNITS)[number];

/** Stored on each page. metersPerPixel is the number every measurement is based on. */
export interface Calibration {
  p1: Point;
  p2: Point;
  realDistance: number;
  unit: LengthUnit;
  label: string;
  metersPerPixel: number;
}

export type DocumentStatus = 'queued' | 'processing' | 'done' | 'partial' | 'failed';
export type PageStatus = 'queued' | 'processing' | 'retrying' | 'done' | 'failed';

export interface DocumentInfo {
  id: string;
  name: string;
  kind: 'pdf' | 'image';
  status: DocumentStatus;
  pageCount: number | null;
  pagesDone: number;
  pagesFailed: number;
  error: string | null;
}

export interface PageInfo {
  id: string;
  documentId: string;
  pageNumber: number;
  status: PageStatus;
  attempts: number;
  error: string | null;
  workerId: string | null;
  width: number | null;
  height: number | null;
  calibration: Calibration | null;
}

export interface Shape {
  id: string;
  pageId: string;
  type: ShapeType;
  /** Corner points in pixels of the full-size page image. */
  points: Point[];
  label: string;
  color: string;
  source: 'user' | 'mcp';
}

/** Live updates sent from the server to the browser. */
export type ServerEvent =
  | { type: 'document'; document: DocumentInfo }
  | { type: 'page'; page: PageInfo }
  | { type: 'shape-saved'; shape: Shape }
  | { type: 'shape-deleted'; shapeId: string; pageId: string };
