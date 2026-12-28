import { formatMeasurement, measureShape } from '@shared/measure';
import { Bot, Pentagon, Ruler, Spline, Trash2 } from 'lucide-react';
import { memo } from 'react';
import { centerOn } from '../canvas/viewport';
import { deleteShape, renameShape, selectShape, setTool, useStore } from '../store';

/** Right side: the page scale, every measurement on the page, and the totals. */
export function ShapesPanel() {
  const page = useStore((s) => s.page);
  const shapeIds = useStore((s) => s.shapeIds);

  if (!page) {
    return <aside className="w-80 shrink-0 border-l border-neutral-700 bg-neutral-900 p-4 text-sm text-neutral-500">Open a page to measure it.</aside>;
  }

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-neutral-700 bg-neutral-900">
      <div className="border-b border-neutral-700 p-3">
        {page.calibration ? (
          <div className="flex items-center justify-between text-sm">
            <span>
              <Ruler size={14} className="mr-1.5 inline text-amber-400" />
              Scale: <b>{page.calibration.label}</b>
            </span>
            <button onClick={() => setTool('calibrate')} className="text-xs text-blue-400 hover:underline">
              Change
            </button>
          </div>
        ) : (
          <div className="rounded border border-amber-600/50 bg-amber-950/40 p-2.5 text-sm">
            <p className="text-amber-200">No scale set: values are in pixels.</p>
            <button onClick={() => setTool('calibrate')} className="mt-1.5 text-xs text-blue-400 hover:underline">
              Set the scale (C)
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        {shapeIds.length === 0 && (
          <p className="p-4 text-sm text-neutral-500">No measurements yet. Pick Length (L) or Area (A) and click on the drawing.</p>
        )}
        {shapeIds.map((id) => (
          <ShapeRow key={id} id={id} />
        ))}
      </div>

      <Totals />
    </aside>
  );
}

/** memo + selector by id, same as on the canvas: renaming one shape re-renders one row. */
const ShapeRow = memo(function ShapeRow({ id }: { id: string }) {
  const shape = useStore((s) => s.shapes[id]);
  const selected = useStore((s) => s.selectedId === id);
  const calibration = useStore((s) => s.page?.calibration ?? null);
  if (!shape) return null;

  const Icon = shape.type === 'area' ? Pentagon : Spline;
  return (
    <div
      onClick={() => {
        selectShape(id);
        centerOn(shape.points);
      }}
      className={`flex cursor-pointer items-center gap-2 border-b border-neutral-800 px-3 py-2 ${selected ? 'bg-blue-950' : 'hover:bg-neutral-800'}`}
    >
      <Icon size={16} style={{ color: shape.color }} className="shrink-0" />
      <div className="min-w-0 flex-1">
        <input
          key={shape.label} // a new label from the server resets the input
          defaultValue={shape.label}
          placeholder={shape.type === 'area' ? 'Name this area' : 'Name this length'}
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => renameShape(id, e.target.value.trim())}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          className="w-full bg-transparent text-sm outline-none placeholder:text-neutral-500 focus:border-b focus:border-blue-500"
        />
        <div className="flex items-center gap-1 text-xs text-neutral-400 tabular-nums">
          {measureShape(shape.type, shape.points, calibration).text}
          {shape.source === 'mcp' && (
            <span title="Added by an AI client through MCP" className="ml-1 flex items-center gap-0.5 text-violet-400">
              <Bot size={12} /> AI
            </span>
          )}
        </div>
      </div>
      <button
        title="Delete"
        onClick={(e) => {
          e.stopPropagation();
          void deleteShape(id);
        }}
        className="rounded p-1 text-neutral-500 hover:bg-neutral-700 hover:text-red-400"
      >
        <Trash2 size={15} />
      </button>
    </div>
  );
});

function Totals() {
  const shapes = useStore((s) => s.shapes);
  const calibration = useStore((s) => s.page?.calibration ?? null);

  const total = (type: 'length' | 'area') => {
    const values = Object.values(shapes)
      .filter((shape) => shape.type === type)
      .map((shape) => measureShape(type, shape.points, calibration));
    if (values.length === 0) return '–';
    return formatMeasurement(values.reduce((sum, m) => sum + m.value, 0), values[0].unit).text;
  };

  return (
    <div className="space-y-1 border-t border-neutral-700 p-3 text-sm">
      <div className="flex justify-between">
        <span className="text-neutral-400">Total length</span>
        <span className="tabular-nums">{total('length')}</span>
      </div>
      <div className="flex justify-between">
        <span className="text-neutral-400">Total area</span>
        <span className="tabular-nums">{total('area')}</span>
      </div>
    </div>
  );
}
