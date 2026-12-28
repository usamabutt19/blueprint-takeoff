import { Hand, Maximize, MousePointer2, Pentagon, Ruler, Spline, ZoomIn, ZoomOut, type LucideIcon } from 'lucide-react';
import { fitToScreen, useZoomLevel, zoomBy } from '../canvas/viewport';
import { setTool, useStore, type Tool } from '../store';

const TOOLS: { tool: Tool; label: string; key: string; Icon: LucideIcon }[] = [
  { tool: 'select', label: 'Select', key: 'V', Icon: MousePointer2 },
  { tool: 'pan', label: 'Pan', key: 'H', Icon: Hand },
  { tool: 'calibrate', label: 'Set scale', key: 'C', Icon: Ruler },
  { tool: 'length', label: 'Length', key: 'L', Icon: Spline },
  { tool: 'area', label: 'Area', key: 'A', Icon: Pentagon },
];

export function Toolbar() {
  const current = useStore((s) => s.tool);
  const page = useStore((s) => s.page);
  const documentName = useStore((s) => s.documents.find((d) => d.id === page?.documentId)?.name);
  const zoom = useZoomLevel((s) => s.zoom);

  return (
    <header className="flex h-12 items-center gap-1 border-b border-neutral-700 bg-neutral-900 px-3">
      <span className="mr-4 font-semibold">Blueprint Takeoff</span>

      {TOOLS.map(({ tool, label, key, Icon }) => (
        <button
          key={tool}
          title={`${label} (${key})`}
          disabled={!page}
          onClick={() => setTool(tool)}
          className={`flex items-center gap-1.5 rounded px-2.5 py-1.5 text-sm disabled:opacity-40 ${
            current === tool ? 'bg-blue-600 text-white' : 'text-neutral-300 hover:bg-neutral-700'
          }`}
        >
          <Icon size={16} />
          {label}
        </button>
      ))}

      <div className="ml-4 flex items-center gap-1 text-neutral-300">
        <button title="Zoom out (-)" disabled={!page} onClick={() => zoomBy(1 / 1.25)} className="rounded p-1.5 hover:bg-neutral-700 disabled:opacity-40">
          <ZoomOut size={16} />
        </button>
        <span className="w-12 text-center text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
        <button title="Zoom in (+)" disabled={!page} onClick={() => zoomBy(1.25)} className="rounded p-1.5 hover:bg-neutral-700 disabled:opacity-40">
          <ZoomIn size={16} />
        </button>
        <button title="Fit to screen (0)" disabled={!page} onClick={fitToScreen} className="rounded p-1.5 hover:bg-neutral-700 disabled:opacity-40">
          <Maximize size={16} />
        </button>
      </div>

      {page && (
        <span className="ml-auto truncate text-sm text-neutral-400">
          {documentName} · page {page.pageNumber}
        </span>
      )}
    </header>
  );
}
