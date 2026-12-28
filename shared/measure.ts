// Measurement math. Shapes are stored in image pixels; real-world values are
// calculated from the page's calibration whenever they are shown.

import type { Calibration, LengthUnit, Point, ShapeType } from './types';

// ---------- geometry (pixels) ----------

export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Total length of a line with several segments. */
export function polylineLength(points: Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distance(points[i - 1], points[i]);
  return total;
}

/** Area of a polygon with the shoelace formula. Works for any corner order. */
export function polygonArea(points: Point[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

export function averagePoint(points: Point[]): Point {
  const x = points.reduce((sum, p) => sum + p.x, 0) / points.length;
  const y = points.reduce((sum, p) => sum + p.y, 0) / points.length;
  return { x, y };
}

/** The point halfway along a line (where its label goes). */
export function polylineMidpoint(points: Point[]): Point {
  let remaining = polylineLength(points) / 2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const segment = distance(a, b);
    if (segment > 0 && remaining <= segment) {
      const t = remaining / segment;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    remaining -= segment;
  }
  return points[points.length - 1];
}

/** Holding Shift: turn the segment to the nearest 45° angle. */
export function snapToAngle(from: Point, to: Point): Point {
  const length = distance(from, to);
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / step) * step;
  return { x: from.x + length * Math.cos(angle), y: from.y + length * Math.sin(angle) };
}

/** A double-click also fires two clicks, so the last point gets added twice. Remove such repeats. */
export function removeRepeatedPoints(points: Point[], tolerance: number): Point[] {
  return points.filter((p, i) => i === 0 || distance(points[i - 1], p) > tolerance);
}

export function clampToPage(p: Point, width: number, height: number): Point {
  return { x: Math.min(Math.max(p.x, 0), width), y: Math.min(Math.max(p.y, 0), height) };
}

// ---------- units ----------

const METERS_PER_UNIT: Record<LengthUnit, number> = { m: 1, cm: 0.01, mm: 0.001, ft: 0.3048, in: 0.0254 };

export function toMeters(value: number, unit: LengthUnit): number {
  return value * METERS_PER_UNIT[unit];
}

export function createCalibration(p1: Point, p2: Point, realDistance: number, unit: LengthUnit, label: string): Calibration {
  const pixels = distance(p1, p2);
  if (pixels === 0) throw new Error('The two calibration points must be different');
  if (!(realDistance > 0)) throw new Error('The distance must be greater than 0');
  return { p1, p2, realDistance, unit, label, metersPerPixel: toMeters(realDistance, unit) / pixels };
}

export interface Measurement {
  value: number;
  unit: string;
  text: string;
}

export function formatMeasurement(value: number, unit: string): Measurement {
  const digits = unit.startsWith('px') ? 0 : 2;
  const number = value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return { value, unit, text: `${number} ${unit}` };
}

/**
 * Pixels to real units. A page calibrated in ft or in shows feet; otherwise meters.
 * Length is multiplied by the scale once, area by the scale squared.
 */
export function measureShape(type: ShapeType, points: Point[], calibration: Calibration | null): Measurement {
  const pixels = type === 'length' ? polylineLength(points) : polygonArea(points);
  if (!calibration) return formatMeasurement(pixels, type === 'length' ? 'px' : 'px²');

  const imperial = calibration.unit === 'ft' || calibration.unit === 'in';
  const unitsPerPixel = calibration.metersPerPixel / (imperial ? METERS_PER_UNIT.ft : 1);
  if (type === 'length') return formatMeasurement(pixels * unitsPerPixel, imperial ? 'ft' : 'm');
  return formatMeasurement(pixels * unitsPerPixel * unitsPerPixel, imperial ? 'ft²' : 'm²');
}

// ---------- reading what the user types in the calibration dialog ----------

// A number, a fraction or a mixed number: "12", "0.5", "3/4", "1 3/4".
const NUMBER = String.raw`(\d+\s+\d+/\d+|\d+/\d+|\d+(?:\.\d+)?)`;
// Feet and inches the way drawings print them: 30', 30' 6", 23' - 1 3/4"
const FEET_INCHES = new RegExp(String.raw`^${NUMBER}\s*(?:'|ft)\s*(?:-?\s*${NUMBER}\s*(?:"|in)?)?$`);
// A number with an optional unit: 10, 10 m, 6"
const NUMBER_UNIT = new RegExp(String.raw`^${NUMBER}\s*(m|cm|mm|ft|in|'|")?$`);

function readNumber(text: string): number {
  const fraction = /^(?:(\d+)\s+)?(\d+)\/(\d+)$/.exec(text);
  if (!fraction) return Number(text);
  const [, whole = '0', top, bottom] = fraction;
  return Number(bottom) === 0 ? NaN : Number(whole) + Number(top) / Number(bottom);
}

export function parseDistance(input: string, defaultUnit: LengthUnit): { value: number; unit: LengthUnit; label: string } | null {
  const text = input.trim().toLowerCase().replace(/[’′]/g, "'").replace(/[”″]/g, '"');

  const feetInches = FEET_INCHES.exec(text);
  if (feetInches) {
    const value = readNumber(feetInches[1]) + (feetInches[2] ? readNumber(feetInches[2]) / 12 : 0);
    return value > 0 ? { value, unit: 'ft', label: input.trim() } : null;
  }

  const numberUnit = NUMBER_UNIT.exec(text);
  if (!numberUnit) return null;
  const value = readNumber(numberUnit[1]);
  const typed = numberUnit[2];
  const unit: LengthUnit = typed === "'" ? 'ft' : typed === '"' ? 'in' : ((typed as LengthUnit | undefined) ?? defaultUnit);
  return value > 0 ? { value, unit, label: `${numberUnit[1]} ${unit}` } : null;
}
