import { describe, expect, it } from 'vitest';
import { createCalibration, measureShape, parseDistance, polygonArea, polylineLength } from './measure';

const square = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
];

describe('geometry', () => {
  it('adds up the segments of a line', () => {
    expect(polylineLength([{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 3, y: 10 }])).toBe(11);
  });

  it('measures a square in either corner order', () => {
    expect(polygonArea(square)).toBe(10_000);
    expect(polygonArea([...square].reverse())).toBe(10_000);
  });

  it('measures an L-shaped (concave) room', () => {
    const lShape = [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 10 },
      { x: 10, y: 10 },
      { x: 10, y: 20 },
      { x: 0, y: 20 },
    ];
    expect(polygonArea(lShape)).toBe(300);
  });
});

describe('measureShape', () => {
  // 100 px = 10 m, so 1 px = 0.1 m
  const metric = createCalibration({ x: 0, y: 0 }, { x: 100, y: 0 }, 10, 'm', '10 m');

  it('shows pixels before calibration', () => {
    expect(measureShape('area', square, null).text).toBe('10,000 px²');
  });

  it('scales length once and area squared', () => {
    expect(measureShape('length', [{ x: 0, y: 0 }, { x: 50, y: 0 }], metric).value).toBeCloseTo(5);
    expect(measureShape('area', square, metric).value).toBeCloseTo(100); // 10 m × 10 m
  });

  it('shows feet when calibrated in feet', () => {
    const feet = createCalibration({ x: 0, y: 0 }, { x: 100, y: 0 }, 20, 'ft', '20 ft');
    expect(measureShape('area', square, feet).text).toBe('400.00 ft²');
  });

  it('rejects two identical points', () => {
    expect(() => createCalibration({ x: 5, y: 5 }, { x: 5, y: 5 }, 10, 'm', '10 m')).toThrow();
  });
});

describe('parseDistance', () => {
  it.each([
    ['10', 10, 'm'],
    ['10 m', 10, 'm'],
    ['30 ft', 30, 'ft'],
    ["30'", 30, 'ft'],
    ['6"', 6, 'in'],
    [`30' 6"`, 30.5, 'ft'],
    // as printed on architectural drawings
    [`23' - 1 3/4"`, 23 + 1.75 / 12, 'ft'],
    [`12'-0"`, 12, 'ft'],
    ['3/4"', 0.75, 'in'],
  ] as const)('reads %s', (input, value, unit) => {
    const result = parseDistance(input, 'm');
    expect(result?.value).toBeCloseTo(value);
    expect(result?.unit).toBe(unit);
  });

  it.each(['', 'abc', '0', '-5', '1/0"'])('rejects %j', (input) => {
    expect(parseDistance(input, 'm')).toBeNull();
  });
});
