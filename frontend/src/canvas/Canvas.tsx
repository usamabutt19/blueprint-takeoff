import { clampToPage, distance, snapToAngle } from '@shared/measure';
import type { Point } from '@shared/types';
import type Konva from 'konva';
import type { KonvaEventObject } from 'konva/lib/Node';
import { useEffect, useRef, useState } from 'react';
import { Image as KonvaImage, Layer, Stage } from 'react-konva';
import { pageImageUrl } from '../api';
import { addDraftPoint, finishDrawing, openCalibrationDialog, selectShape, showMessage, useStore } from '../store';
import { DraftLayer, isClosingArea } from './DraftLayer';
import { CalibrationLine, ShapeNode } from './ShapeNode';
import { fitToScreen, panTo, setPageSize, setStage, useZoomLevel, viewport, wheelZoom } from './viewport';

const CURSORS = { select: 'default', pan: 'grab', calibrate: 'crosshair', length: 'crosshair', area: 'crosshair' };

/**
 * The drawing area. Four layers, each its own <canvas>, so a change in one does not redraw the others:
 * 1. the page image (never changes)  2. the shapes  3. the scale line  4. the shape being drawn
 */
export function Canvas() {
  const pageId = useStore((s) => s.page?.id);
  const tool = useStore((s) => s.tool);
  const shapeIds = useStore((s) => s.shapeIds);
  const moving = useZoomLevel((s) => s.moving);
  const image = usePageImage(pageId);

  const boxRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const spaceHeld = useRef(false);
  const ignoreNextClick = useRef(false);
  const lastTwoClicks = useRef<Point[]>([]); // screen positions, to tell a real double-click

  useEffect(() => {
    setStage(stageRef.current);
    return () => setStage(null);
  }, []);

  // The stage fills its box, also when the window is resized.
  useEffect(() => {
    const box = boxRef.current!;
    const observer = new ResizeObserver(() => setSize({ width: box.clientWidth, height: box.clientHeight }));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  // A new page image: fit it to the screen.
  const hasSize = size.width > 0;
  useEffect(() => {
    if (!image || !hasSize) return;
    setPageSize(image.width, image.height);
    fitToScreen();
  }, [image, hasSize]);

  // Hold Space to pan with the left mouse button in any tool.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isTyping(e.target)) return;
      e.preventDefault(); // otherwise the page scrolls
      spaceHeld.current = true;
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceHeld.current = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  /** Mouse position in image pixels, kept inside the page. */
  function mouseOnPage(): Point | null {
    const mouse = stageRef.current?.getRelativePointerPosition();
    return mouse && image ? clampToPage(mouse, image.width, image.height) : null;
  }

  function startPan(e: MouseEvent) {
    const stage = stageRef.current!;
    const start = { mouseX: e.clientX, mouseY: e.clientY, x: viewport.x, y: viewport.y };
    stage.container().style.cursor = 'grabbing';

    // Listen on window, so the drag keeps working when the mouse leaves the canvas.
    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - start.mouseX;
      const dy = ev.clientY - start.mouseY;
      if (Math.abs(dx) + Math.abs(dy) > 3) ignoreNextClick.current = true; // it was a drag, not a click
      panTo(start.x + dx, start.y + dy);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      stage.container().style.cursor = '';
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  function onMouseDown(e: KonvaEventObject<MouseEvent>) {
    ignoreNextClick.current = false;
    const { button } = e.evt;
    if (button === 1 || (button === 0 && (useStore.getState().tool === 'pan' || spaceHeld.current))) {
      e.evt.preventDefault();
      startPan(e.evt);
    }
  }

  function onClick(e: KonvaEventObject<MouseEvent>) {
    if (e.evt.button !== 0) return;
    lastTwoClicks.current = [lastTwoClicks.current[1], { x: e.evt.clientX, y: e.evt.clientY }];
    if (ignoreNextClick.current || spaceHeld.current) return;

    const { tool, draft } = useStore.getState();
    const point = mouseOnPage();
    if (!point || !image || tool === 'pan') return;

    if (tool === 'select') {
      const shape = e.target.findAncestor('.shape', true);
      selectShape(shape ? shape.id() : null);
      return;
    }

    // Shift: keep the new segment at 0°, 45° or 90°.
    const last = draft[draft.length - 1];
    const next = e.evt.shiftKey && last ? clampToPage(snapToAngle(last, point), image.width, image.height) : point;

    if (tool === 'calibrate') {
      if (!last) addDraftPoint(next);
      else if (distance(last, next) * viewport.scale > 4) openCalibrationDialog(last, next); // not the 2nd click of a double-click
      return;
    }

    if (isClosingArea(tool, draft, next)) void finishDrawing();
    else addDraftPoint(next);
  }

  function onDblClick(e: KonvaEventObject<MouseEvent>) {
    // Konva sends dblclick for ANY two quick clicks, even far apart (fast corner clicking).
    // Only finish the shape if both clicks were at the same spot.
    const [before, last] = lastTwoClicks.current;
    if (e.evt.button !== 0 || !before || !last || distance(before, last) > 6) return;
    const tool = useStore.getState().tool;
    if (tool === 'length' || tool === 'area') void finishDrawing();
  }

  function onWheel(e: KonvaEventObject<WheelEvent>) {
    e.evt.preventDefault();
    const mouse = stageRef.current?.getPointerPosition();
    const delta = e.evt.deltaMode === 1 ? e.evt.deltaY * 16 : e.evt.deltaY; // Firefox can send lines instead of pixels
    if (mouse) wheelZoom(delta, mouse);
  }

  return (
    <div ref={boxRef} className="relative h-full w-full overflow-hidden bg-neutral-800" style={{ cursor: CURSORS[tool] }}>
      <Stage
        ref={stageRef}
        width={size.width}
        height={size.height}
        onMouseDown={onMouseDown}
        onClick={onClick}
        onDblClick={onDblClick}
        onWheel={onWheel}
        onContextMenu={(e) => e.evt.preventDefault()}
      >
        <Layer listening={false}>{image && <KonvaImage image={image} />}</Layer>
        {/* Shapes only need mouse hit-testing in the Select tool, and not while the view moves. */}
        <Layer listening={tool === 'select' && !moving}>
          {shapeIds.map((id) => (
            <ShapeNode key={id} id={id} />
          ))}
        </Layer>
        <Layer listening={false}>
          <CalibrationLine />
        </Layer>
        <DraftLayer />
      </Stage>
      {!image && <div className="absolute inset-0 grid place-items-center text-sm text-neutral-400">Loading page…</div>}
      <Hint />
    </div>
  );
}

/**
 * Downloads the page image and decodes it with createImageBitmap, which does the slow work
 * off the main thread. A 6000 px page decoded on the main thread would freeze the UI.
 */
function usePageImage(pageId: string | undefined) {
  const [image, setImage] = useState<ImageBitmap | null>(null);

  useEffect(() => {
    if (!pageId) return;
    let cancelled = false;
    setImage(null);
    fetch(pageImageUrl(pageId))
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.blob();
      })
      .then((blob) => createImageBitmap(blob))
      .then((bitmap) => (cancelled ? bitmap.close() : setImage(bitmap)))
      .catch((err: Error) => !cancelled && showMessage(`Could not load the page image: ${err.message}`, true));
    return () => {
      cancelled = true;
    };
  }, [pageId]);

  // Free the decoded image (it can be 100+ MB) once a new one has replaced it on screen.
  useEffect(() => () => image?.close(), [image]);

  return image;
}

function Hint() {
  const tool = useStore((s) => s.tool);
  const points = useStore((s) => s.draft.length);
  const hasScale = useStore((s) => Boolean(s.page?.calibration));

  const hints = {
    select: 'Click a shape to select it · Delete removes it · Scroll to zoom · Hold Space and drag to pan',
    pan: 'Drag to move the drawing · Scroll to zoom',
    calibrate:
      points === 0
        ? 'Click the start of a dimension you know, e.g. a printed 10\'-0" line'
        : 'Click the end of the dimension · Shift keeps it straight · Esc cancels',
    length: points === 0 ? 'Click to start a length' : 'Click to add points · Double-click or Enter to finish · Backspace removes a point',
    area: points < 3 ? 'Click the corners of the area' : 'Double-click, Enter, or click the first point to close the area',
  };
  const noScale = !hasScale && (tool === 'length' || tool === 'area') ? 'No scale set yet, so values are in pixels. ' : '';

  return (
    <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded bg-black/75 px-3 py-1.5 text-xs whitespace-nowrap text-white">
      {noScale + hints[tool]}
    </div>
  );
}

export const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.closest('input, textarea, select') !== null;
