import { distance, parseDistance } from '@shared/measure';
import { LENGTH_UNITS, type LengthUnit } from '@shared/types';
import { useState, type FormEvent } from 'react';
import { cancelDrawing, saveCalibration, useStore } from '../store';

/** Opens after the two scale points are clicked: "how long is this line in real life?" */
export function CalibrationDialog() {
  const pending = useStore((s) => s.pendingCalibration);
  const [text, setText] = useState('');
  const [unit, setUnit] = useState<LengthUnit>('ft');
  if (!pending) return null;

  const parsed = parseDistance(text, unit);
  const pixels = distance(pending.p1, pending.p2);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!parsed || !pending) return;
    void saveCalibration(pending.p1, pending.p2, parsed.value, parsed.unit, parsed.label);
    setText('');
  }

  return (
    <div className="fixed inset-0 z-20 grid place-items-center bg-black/50" onMouseDown={cancelDrawing}>
      <form
        onSubmit={submit}
        onMouseDown={(e) => e.stopPropagation()}
        className="w-96 rounded-lg border border-neutral-700 bg-neutral-900 p-5 shadow-xl"
      >
        <h2 className="text-lg font-semibold">Set the scale</h2>
        <p className="mt-1 text-sm text-neutral-400">
          The line you drew is {pixels.toFixed(0)} px long. How long is it in real life?
        </p>

        <div className="mt-4 flex gap-2">
          <input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && cancelDrawing()}
            placeholder={`e.g. 12'-6" or 3.5`}
            className="flex-1 rounded border border-neutral-600 bg-neutral-800 px-3 py-2 outline-none focus:border-blue-500"
          />
          <select
            value={unit}
            onChange={(e) => setUnit(e.target.value as LengthUnit)}
            className="rounded border border-neutral-600 bg-neutral-800 px-2"
          >
            {LENGTH_UNITS.map((u) => (
              <option key={u}>{u}</option>
            ))}
          </select>
        </div>
        <p className="mt-2 h-5 text-xs text-neutral-400">
          {text && !parsed ? (
            <span className="text-red-400">Type a number, e.g. 10, 3.5 m, 12' 6" or 23'-1 3/4"</span>
          ) : parsed ? (
            `Scale will be: ${parsed.label}`
          ) : (
            'Feet and inches as printed on drawings also work: 12\'-6"'
          )}
        </p>

        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={cancelDrawing} className="rounded px-3 py-1.5 text-sm hover:bg-neutral-700">
            Cancel
          </button>
          <button type="submit" disabled={!parsed} className="rounded bg-blue-600 px-3 py-1.5 text-sm text-white disabled:opacity-40">
            Set scale
          </button>
        </div>
      </form>
    </div>
  );
}
