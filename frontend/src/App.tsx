import { useEffect } from 'react';
import { listenToServer } from './api';
import { Canvas, isTyping } from './canvas/Canvas';
import { fitToScreen, zoomBy } from './canvas/viewport';
import { CalibrationDialog } from './components/CalibrationDialog';
import { DocumentsPanel } from './components/DocumentsPanel';
import { ShapesPanel } from './components/ShapesPanel';
import { Toolbar } from './components/Toolbar';
import {
  cancelDrawing,
  deleteShape,
  finishDrawing,
  handleServerEvent,
  loadDocuments,
  refreshAll,
  selectShape,
  setTool,
  undoDraftPoint,
  useStore,
  type Tool,
} from './store';

const TOOL_KEYS: Record<string, Tool> = { v: 'select', h: 'pan', c: 'calibrate', l: 'length', a: 'area' };

export function App() {
  const hasPage = useStore((s) => s.page !== null);
  const message = useStore((s) => s.message);

  // Live updates. On every (re)connect, load everything again in case we missed events.
  useEffect(() => {
    void loadDocuments();
    return listenToServer(handleServerEvent, () => void refreshAll());
  }, []);

  useEffect(() => {
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="flex h-full flex-col">
      <Toolbar />
      <div className="flex min-h-0 flex-1">
        <DocumentsPanel />
        <main className="min-w-0 flex-1">
          {hasPage ? (
            <Canvas />
          ) : (
            <div className="grid h-full place-items-center text-neutral-500">Upload a blueprint, or open a page on the left.</div>
          )}
        </main>
        <ShapesPanel />
      </div>

      <CalibrationDialog />
      {message && (
        <div
          className={`fixed top-14 left-1/2 z-30 -translate-x-1/2 rounded px-4 py-2 text-sm text-white shadow-lg ${
            message.isError ? 'bg-red-700' : 'bg-neutral-700'
          }`}
        >
          {message.text}
        </div>
      )}
    </div>
  );
}

function onKeyDown(e: KeyboardEvent) {
  if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
  const { page, draft, selectedId, pendingCalibration } = useStore.getState();
  if (!page || pendingCalibration) return;

  const key = e.key.toLowerCase();
  if (TOOL_KEYS[key]) return setTool(TOOL_KEYS[key]);

  switch (e.key) {
    case 'Escape':
      if (draft.length > 0) cancelDrawing();
      else selectShape(null);
      break;
    case 'Enter':
      void finishDrawing();
      break;
    case 'Backspace':
    case 'Delete':
      if (draft.length > 0) undoDraftPoint();
      else if (selectedId) void deleteShape(selectedId);
      break;
    case '+':
    case '=':
      zoomBy(1.25);
      break;
    case '-':
      zoomBy(1 / 1.25);
      break;
    case '0':
      fitToScreen();
      break;
  }
}
