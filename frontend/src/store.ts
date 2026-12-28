import { createCalibration, removeRepeatedPoints } from '@shared/measure';
import type { DocumentInfo, LengthUnit, PageInfo, Point, ServerEvent, Shape, ShapeType } from '@shared/types';
import { create } from 'zustand';
import * as api from './api';
import { viewport } from './canvas/viewport';

export type Tool = 'select' | 'pan' | 'calibrate' | 'length' | 'area';

interface State {
  documents: DocumentInfo[];
  pagesByDocument: Record<string, PageInfo[]>; // loaded when a document is expanded in the sidebar

  page: PageInfo | null; // the page open on the canvas
  shapes: Record<string, Shape>; // its shapes by id, so each shape can be read (and re-rendered) on its own
  shapeIds: string[];
  selectedId: string | null;

  tool: Tool;
  draft: Point[]; // points clicked so far with the current tool
  pendingCalibration: { p1: Point; p2: Point } | null; // opens the "set the scale" dialog

  message: { text: string; isError: boolean } | null;
  openWhenReady: string | null; // after an upload: open this document's page 1 once it is rendered
}

export const useStore = create<State>(() => ({
  documents: [],
  pagesByDocument: {},
  page: null,
  shapes: {},
  shapeIds: [],
  selectedId: null,
  tool: 'select',
  draft: [],
  pendingCalibration: null,
  message: null,
  openWhenReady: null,
}));

// The actions below are plain functions. Components import and call them directly.
const set = useStore.setState;
const get = useStore.getState;

const COLORS = ['#1e88e5', '#e53935', '#43a047', '#fb8c00', '#8e24aa', '#00897b'];
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

let messageTimer: ReturnType<typeof setTimeout> | undefined;
export function showMessage(text: string, isError = false) {
  set({ message: { text, isError } });
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => set({ message: null }), isError ? 6000 : 3500);
}

// ---------- tools ----------

export function setTool(tool: Tool) {
  set({ tool, draft: [], pendingCalibration: null });
}

export function selectShape(id: string | null) {
  set({ selectedId: id });
}

export function addDraftPoint(point: Point) {
  set((s) => ({ draft: [...s.draft, point] }));
}

export function undoDraftPoint() {
  set((s) => ({ draft: s.draft.slice(0, -1) }));
}

export function cancelDrawing() {
  set({ draft: [], pendingCalibration: null });
}

/** Calibrate tool: both points are clicked, now ask for the real distance. */
export function openCalibrationDialog(p1: Point, p2: Point) {
  set({ draft: [], pendingCalibration: { p1, p2 } });
}

// ---------- documents ----------

export async function loadDocuments() {
  set({ documents: await api.listDocuments() });
}

export async function loadPages(documentId: string) {
  const { pages } = await api.getDocument(documentId);
  set((s) => ({ pagesByDocument: { ...s.pagesByDocument, [documentId]: pages } }));
  return pages;
}

function putDocument(document: DocumentInfo) {
  set((s) => {
    const exists = s.documents.some((d) => d.id === document.id);
    return {
      documents: exists ? s.documents.map((d) => (d.id === document.id ? document : d)) : [document, ...s.documents],
    };
  });
}

export async function uploadFiles(files: File[]) {
  try {
    const { documents, rejected } = await api.uploadFiles(files);
    documents.forEach(putDocument);
    if (rejected.length) showMessage(rejected.join('; '), true);
    else showMessage(`Uploaded ${documents.length} file(s). Rendering in the background…`);

    // Nothing open yet: open the first upload. An image is ready now, a PDF once page 1 is rendered.
    const first = documents[0];
    if (get().page || !first) return;
    if (first.status === 'done') {
      const pages = await loadPages(first.id);
      await openPage(pages[0]);
    } else {
      set({ openWhenReady: first.id });
    }
  } catch (err) {
    showMessage(errorText(err), true);
  }
}

export async function retryFailed(documentId: string) {
  try {
    const { requeued } = await api.retryFailed(documentId);
    showMessage(`Retrying ${requeued} page(s)`);
  } catch (err) {
    showMessage(errorText(err), true);
  }
}

// ---------- the open page and its shapes ----------

export async function openPage(page: PageInfo) {
  try {
    const shapes = await api.listShapes(page.id);
    set({
      page,
      shapes: Object.fromEntries(shapes.map((shape) => [shape.id, shape])),
      shapeIds: shapes.map((shape) => shape.id),
      selectedId: null,
      draft: [],
      pendingCalibration: null,
    });
  } catch (err) {
    showMessage(`Could not open the page: ${errorText(err)}`, true);
  }
}

function putShape(shape: Shape) {
  set((s) => {
    if (s.page?.id !== shape.pageId) return s;
    const old = s.shapes[shape.id];
    // Our own save comes back as a live event. If nothing changed, keep the old object
    // so the shape is not re-rendered for nothing.
    const unchanged =
      old && old.label === shape.label && old.color === shape.color && JSON.stringify(old.points) === JSON.stringify(shape.points);
    if (unchanged) return s;
    return { shapes: { ...s.shapes, [shape.id]: shape }, shapeIds: old ? s.shapeIds : [...s.shapeIds, shape.id] };
  });
}

function removeShapeLocally(id: string) {
  set((s) => {
    if (!s.shapes[id]) return s;
    const { [id]: _removed, ...rest } = s.shapes;
    return { shapes: rest, shapeIds: s.shapeIds.filter((x) => x !== id), selectedId: s.selectedId === id ? null : s.selectedId };
  });
}

// Shape changes are "optimistic": the screen changes first, then the change is saved.
// If saving fails, the change is undone and an error is shown.

/** Double-click, Enter, or clicking the first point of an area. */
export async function finishDrawing() {
  const { tool, draft, page, shapeIds } = get();
  const points = removeRepeatedPoints(draft, 3 / viewport.scale); // points closer than 3 screen pixels
  set({ draft: [] });
  if (!page) return;

  let type: ShapeType | null = null;
  if (tool === 'length' && points.length >= 2) type = 'length';
  if (tool === 'area' && points.length >= 3) type = 'area';
  if (!type) {
    if (points.length > 0) showMessage(tool === 'area' ? 'An area needs at least 3 points' : 'A length needs at least 2 points');
    return;
  }

  const shape: Shape = {
    id: crypto.randomUUID(),
    pageId: page.id,
    type,
    points,
    label: '',
    color: COLORS[shapeIds.length % COLORS.length],
    source: 'user',
  };
  putShape(shape);
  set({ selectedId: shape.id });
  try {
    await api.createShape(page.id, { id: shape.id, type, points, label: '', color: shape.color });
  } catch (err) {
    removeShapeLocally(shape.id);
    showMessage(`Could not save the shape: ${errorText(err)}`, true);
  }
}

export async function renameShape(id: string, label: string) {
  const before = get().shapes[id];
  if (!before || before.label === label) return;
  putShape({ ...before, label });
  try {
    await api.renameShape(id, label);
  } catch (err) {
    putShape(before);
    showMessage(`Could not rename: ${errorText(err)}`, true);
  }
}

export async function deleteShape(id: string) {
  const before = get().shapes[id];
  if (!before) return;
  removeShapeLocally(id);
  try {
    await api.deleteShape(id);
  } catch (err) {
    putShape(before);
    showMessage(`Could not delete: ${errorText(err)}`, true);
  }
}

export async function saveCalibration(p1: Point, p2: Point, realDistance: number, unit: LengthUnit, label: string) {
  const page = get().page;
  if (!page) return;
  // Back to Select, so the next click doesn't start another scale by accident.
  set({ pendingCalibration: null, tool: 'select', page: { ...page, calibration: createCalibration(p1, p2, realDistance, unit, label) } });
  try {
    await api.setCalibration(page.id, { p1, p2, realDistance, unit, label });
    showMessage(`Scale set: ${label}. All measurements updated.`);
  } catch (err) {
    if (get().page?.id === page.id) set({ page });
    showMessage(`Could not save the scale: ${errorText(err)}`, true);
  }
}

// ---------- live updates from the server ----------

export function handleServerEvent(event: ServerEvent) {
  switch (event.type) {
    case 'document': {
      const doc = event.document;
      putDocument(doc);
      // The page list exists once a worker has counted the pages. Reload it if it is shown.
      const pages = get().pagesByDocument[doc.id];
      if (pages && doc.pageCount !== null && pages.length !== doc.pageCount) void loadPages(doc.id);
      break;
    }
    case 'page': {
      const page = event.page;
      set((s) => {
        const list = s.pagesByDocument[page.documentId];
        return {
          pagesByDocument: list
            ? { ...s.pagesByDocument, [page.documentId]: list.map((p) => (p.id === page.id ? page : p)) }
            : s.pagesByDocument,
          page: s.page?.id === page.id ? page : s.page, // e.g. the scale was set in another tab
        };
      });
      if (page.status === 'done' && page.pageNumber === 1 && get().openWhenReady === page.documentId) {
        set({ openWhenReady: null });
        void openPage(page);
      }
      break;
    }
    case 'shape-saved': {
      const isNew = !get().shapes[event.shape.id];
      putShape(event.shape);
      if (isNew && event.shape.source === 'mcp' && get().page?.id === event.shape.pageId) {
        showMessage(`AI client added "${event.shape.label}"`);
      }
      break;
    }
    case 'shape-deleted':
      removeShapeLocally(event.shapeId);
      break;
  }
}

/** On (re)connect: events sent while we were offline are lost, so load everything again. */
export async function refreshAll() {
  await loadDocuments();
  for (const documentId of Object.keys(get().pagesByDocument)) void loadPages(documentId);
  const page = get().page;
  if (page) await openPage(page);
}
