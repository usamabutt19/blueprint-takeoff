import type { Point } from '@shared/types';
import type Konva from 'konva';
import { create } from 'zustand';

/*
 * Zoom and pan are set directly on the Konva stage, not stored in React state.
 * They change many times a second while you scroll or drag. Through React, every shape
 * would re-render each time. This way no shape re-renders while you zoom or pan.
 */

export const viewport = { scale: 1, x: 0, y: 0 };
export const useZoomLevel = create(() => ({ zoom: 1, moving: false }));

let stage: Konva.Stage | null = null;
let page = { width: 0, height: 0 };

export function setStage(value: Konva.Stage | null) {
  stage = value;
}

export function setPageSize(width: number, height: number) {
  page = { width, height };
}

function apply(scale: number, x: number, y: number) {
  if (!stage) return;
  const zoomChanged = scale !== viewport.scale;
  Object.assign(viewport, { scale, x, y });
  stage.scale({ x: scale, y: scale });
  stage.position({ x, y });
  if (zoomChanged) {
    // Labels are scaled by 1/zoom so they stay the same size on screen.
    for (const node of stage.find('.fixed-size')) node.scale({ x: 1 / scale, y: 1 / scale });
    useZoomLevel.setState({ zoom: scale });
  }
  stage.batchDraw();
  markMoving();
}

/*
 * "moving" is true while you zoom or pan, and turns false 150 ms after the last change.
 * Canvas.tsx turns off mouse hit-testing on the shapes layer while it is true:
 * hit-testing draws every shape a second time on a hidden canvas, every frame.
 */
let stopTimer: ReturnType<typeof setTimeout> | undefined;

function markMoving() {
  if (!useZoomLevel.getState().moving) useZoomLevel.setState({ moving: true });
  clearTimeout(stopTimer);
  stopTimer = setTimeout(() => useZoomLevel.setState({ moving: false }), 150);
}

function fitScale() {
  if (!stage || !page.width) return 1;
  return Math.min(stage.width() / page.width, stage.height() / page.height) * 0.95;
}

const clampScale = (scale: number) => Math.min(Math.max(scale, fitScale() / 4), 8);

export function fitToScreen() {
  if (!stage || !page.width) return;
  const scale = fitScale();
  apply(scale, (stage.width() - page.width * scale) / 2, (stage.height() - page.height * scale) / 2);
}

/** Zoom so the point under the mouse stays under the mouse. */
export function zoomAt(screen: Point, factor: number) {
  const scale = clampScale(viewport.scale * factor);
  const imageX = (screen.x - viewport.x) / viewport.scale;
  const imageY = (screen.y - viewport.y) / viewport.scale;
  apply(scale, screen.x - imageX * scale, screen.y - imageY * scale);
}

export function zoomBy(factor: number) {
  if (stage) zoomAt({ x: stage.width() / 2, y: stage.height() / 2 }, factor);
}

export function panTo(x: number, y: number) {
  apply(viewport.scale, x, y);
}

/** Moves a shape to the middle of the screen (clicking it in the list). */
export function centerOn(points: Point[]) {
  if (!stage || points.length === 0) return;
  const x = points.reduce((sum, p) => sum + p.x, 0) / points.length;
  const y = points.reduce((sum, p) => sum + p.y, 0) / points.length;
  apply(viewport.scale, stage.width() / 2 - x * viewport.scale, stage.height() / 2 - y * viewport.scale);
}

// A mouse wheel or trackpad sends many events per frame: add them up and zoom once per frame.
let wheelTotal = 0;
let wheelPoint: Point = { x: 0, y: 0 };
let wheelFrame = 0;

export function wheelZoom(deltaY: number, screen: Point) {
  wheelTotal += deltaY;
  wheelPoint = screen;
  if (wheelFrame) return;
  wheelFrame = requestAnimationFrame(() => {
    zoomAt(wheelPoint, Math.exp(-wheelTotal * 0.0015));
    wheelTotal = 0;
    wheelFrame = 0;
  });
}
