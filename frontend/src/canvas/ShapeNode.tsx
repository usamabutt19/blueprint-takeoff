import { averagePoint, measureShape, polylineMidpoint } from '@shared/measure';
import type { Point } from '@shared/types';
import type Konva from 'konva';
import { memo, useLayoutEffect, useRef } from 'react';
import { Group, Label, Line, Tag, Text } from 'react-konva';
import { useStore } from '../store';
import { viewport } from './viewport';

export const CALIBRATION_COLOR = '#f59e0b';

/** Konva wants points as one flat list: [x1, y1, x2, y2, ...] */
export const flatten = (points: Point[]) => points.flatMap((p) => [p.x, p.y]);

/**
 * One measurement on the canvas.
 * memo + a selector on shapes[id]: this re-renders only when THIS shape changes
 * (or the page scale, which changes its value). Adding shape #300 does not re-render the other 299.
 */
export const ShapeNode = memo(function ShapeNode({ id }: { id: string }) {
  const shape = useStore((s) => s.shapes[id]);
  const selected = useStore((s) => s.selectedId === id);
  const calibration = useStore((s) => s.page?.calibration ?? null);
  if (!shape) return null;

  const isArea = shape.type === 'area';
  const value = measureShape(shape.type, shape.points, calibration).text;
  const labelAt = isArea ? averagePoint(shape.points) : polylineMidpoint(shape.points);

  return (
    <Group id={id} name="shape">
      <Line
        points={flatten(shape.points)}
        closed={isArea}
        fill={isArea ? shape.color + (selected ? '55' : '33') : undefined} // hex colour + transparency
        stroke={shape.color}
        strokeWidth={selected ? 4 : 2.5}
        strokeScaleEnabled={false} // same line width at every zoom
        hitStrokeWidth={14} // easier to click
        lineJoin="round"
        perfectDrawEnabled={false}
      />
      <MeasureLabel x={labelAt.x} y={labelAt.y} text={shape.label ? `${shape.label}\n${value}` : value} color={shape.color} />
    </Group>
  );
});

/**
 * A label that stays the same size on screen at any zoom: it is scaled by 1/zoom,
 * and viewport.ts updates that scale on every node named "fixed-size" when the zoom changes.
 */
export function MeasureLabel({ x, y, text, color }: { x: number; y: number; text: string; color: string }) {
  const ref = useRef<Konva.Label>(null);

  // Centre the label on its point. Its size is known only after Konva has laid out the text.
  useLayoutEffect(() => {
    const label = ref.current;
    if (label) label.offset({ x: label.width() / 2, y: label.height() / 2 });
  }, [text]);

  return (
    <Label ref={ref} x={x} y={y} scaleX={1 / viewport.scale} scaleY={1 / viewport.scale} name="fixed-size">
      <Tag fill="rgba(255,255,255,0.92)" stroke={color} strokeWidth={1.5} cornerRadius={4} />
      <Text text={text} fontSize={13} lineHeight={1.3} padding={5} align="center" fill="#111827" />
    </Label>
  );
}

/** The line the scale was set from, so you can always see what the scale is based on. */
export function CalibrationLine() {
  const calibration = useStore((s) => s.page?.calibration ?? null);
  if (!calibration) return null;
  const { p1, p2 } = calibration;

  return (
    <Group listening={false}>
      <Line points={[p1.x, p1.y, p2.x, p2.y]} stroke={CALIBRATION_COLOR} strokeWidth={2} strokeScaleEnabled={false} />
      <MeasureLabel
        x={(p1.x + p2.x) / 2}
        y={(p1.y + p2.y) / 2}
        text={`Scale: ${calibration.label}`}
        color={CALIBRATION_COLOR}
      />
    </Group>
  );
}
