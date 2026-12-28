import { distance, measureShape, snapToAngle } from '@shared/measure';
import type { Point } from '@shared/types';
import type Konva from 'konva';
import type { KonvaEventObject } from 'konva/lib/Node';
import { useEffect, useRef } from 'react';
import { Circle, Label, Layer, Line, Tag, Text } from 'react-konva';
import { useStore, type Tool } from '../store';
import { CALIBRATION_COLOR, flatten } from './ShapeNode';
import { viewport } from './viewport';

const DRAFT_COLOR = '#22d3ee';
const CLOSE_DISTANCE = 10; // screen pixels

/** Area tool: is this point close enough to the first corner to close the shape? */
export function isClosingArea(tool: Tool, draft: Point[], point: Point) {
  return tool === 'area' && draft.length >= 3 && distance(point, draft[0]) * viewport.scale < CLOSE_DISTANCE;
}

/**
 * The shape being drawn.
 * - The points already clicked come from the store (they change on click).
 * - The dashed line from the last point to the mouse, and its live value, are changed directly
 *   on the Konva nodes. Moving the mouse does not re-render React at all.
 */
export function DraftLayer() {
  const tool = useStore((s) => s.tool);
  const draft = useStore((s) => s.draft);
  const layerRef = useRef<Konva.Layer>(null);
  const rubberBandRef = useRef<Konva.Line>(null);
  const labelRef = useRef<Konva.Label>(null);
  const textRef = useRef<Konva.Text>(null);
  const color = tool === 'calibrate' ? CALIBRATION_COLOR : DRAFT_COLOR;

  useEffect(() => {
    const layer = layerRef.current;
    const stage = layer?.getStage();
    const rubberBand = rubberBandRef.current;
    const label = labelRef.current;
    const text = textRef.current;
    if (!layer || !stage || !rubberBand || !label || !text) return;

    const hide = () => {
      rubberBand.visible(false);
      label.visible(false);
      layer.batchDraw();
    };

    const onMouseMove = (e: KonvaEventObject<MouseEvent>) => {
      const last = draft[draft.length - 1];
      const mouse = stage.getRelativePointerPosition(); // mouse position in image pixels
      if (!last || !mouse) return hide();

      let target = e.evt.shiftKey ? snapToAngle(last, mouse) : mouse;
      const closing = isClosingArea(tool, draft, target);
      if (closing) target = draft[0];

      // Area: also show the line back to the first point, so you see the closed shape.
      const backToStart = tool === 'area' && draft.length >= 2 && !closing ? [draft[0].x, draft[0].y] : [];
      rubberBand.points([last.x, last.y, target.x, target.y, ...backToStart]);
      rubberBand.visible(true);

      const calibration = useStore.getState().page?.calibration ?? null;
      const points = closing ? draft : [...draft, target];
      let value: string;
      if (tool === 'calibrate') value = `${distance(last, target).toFixed(0)} px`;
      else if (tool === 'area' && points.length >= 3) value = measureShape('area', points, calibration).text;
      else value = measureShape('length', points, calibration).text;
      text.text(closing ? `${value} · click to close` : value);

      label.position(target);
      label.scale({ x: 1 / viewport.scale, y: 1 / viewport.scale });
      label.visible(true);
      layer.batchDraw();
    };

    if (draft.length === 0) hide();
    stage.on('mousemove.draft', onMouseMove);
    stage.on('mouseleave.draft', hide);
    return () => {
      stage.off('mousemove.draft');
      stage.off('mouseleave.draft');
    };
  }, [tool, draft]);

  const dotSize = 1 / viewport.scale;
  return (
    <Layer ref={layerRef} listening={false}>
      {tool === 'area' && draft.length >= 3 && <Line points={flatten(draft)} closed fill={DRAFT_COLOR + '22'} />}
      <Line points={flatten(draft)} stroke={color} strokeWidth={2.5} strokeScaleEnabled={false} lineJoin="round" />
      {draft.map((p, i) => (
        <Circle
          key={i}
          x={p.x}
          y={p.y}
          radius={i === 0 ? 5 : 3.5}
          fill="white"
          stroke={color}
          strokeWidth={1.5}
          scaleX={dotSize}
          scaleY={dotSize}
          name="fixed-size"
        />
      ))}
      <Line ref={rubberBandRef} stroke={color} strokeWidth={1.5} dash={[6, 4]} strokeScaleEnabled={false} visible={false} />
      <Label ref={labelRef} offsetX={-14} offsetY={-14} visible={false} name="fixed-size">
        <Tag fill="#0f172a" opacity={0.85} cornerRadius={4} />
        <Text ref={textRef} fill="white" fontSize={12} padding={5} />
      </Label>
    </Layer>
  );
}
