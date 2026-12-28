import type { DocumentInfo, PageInfo, PageStatus } from '@shared/types';
import { ChevronDown, ChevronRight, FileText, Image, RotateCw, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { loadPages, openPage, retryFailed, uploadFiles, useStore } from '../store';

/** Left side: upload files, see each PDF's progress, open a page. */
export function DocumentsPanel() {
  const documents = useStore((s) => s.documents);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  return (
    <aside
      className={`flex w-72 shrink-0 flex-col border-r border-neutral-700 bg-neutral-900 ${dragging ? 'ring-2 ring-blue-500 ring-inset' : ''}`}
      onDragOver={(e) => {
        e.preventDefault(); // needed, or the browser opens the dropped file itself
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void uploadFiles([...e.dataTransfer.files]);
      }}
    >
      <div className="border-b border-neutral-700 p-3">
        <button
          onClick={() => fileInput.current?.click()}
          className="flex w-full items-center justify-center gap-2 rounded bg-blue-600 py-2 text-sm font-medium text-white hover:bg-blue-500"
        >
          <Upload size={16} /> Upload PDFs or images
        </button>
        <p className="mt-1.5 text-center text-xs text-neutral-500">or drop files here · several at once is fine</p>
        <input
          ref={fileInput}
          type="file"
          multiple
          accept=".pdf,.png,.jpg,.jpeg"
          hidden
          onChange={(e) => {
            void uploadFiles([...(e.target.files ?? [])]);
            e.target.value = ''; // so the same file can be picked again
          }}
        />
      </div>

      <div className="flex-1 overflow-y-auto">
        {documents.length === 0 && <p className="p-4 text-sm text-neutral-500">No documents yet.</p>}
        {documents.map((doc) => (
          <DocumentRow key={doc.id} doc={doc} />
        ))}
      </div>
    </aside>
  );
}

function DocumentRow({ doc }: { doc: DocumentInfo }) {
  const [expanded, setExpanded] = useState(false);
  const pages = useStore((s) => s.pagesByDocument[doc.id]);
  const openPageId = useStore((s) => s.page?.id);
  const percent = doc.pageCount ? Math.round(((doc.pagesDone + doc.pagesFailed) / doc.pageCount) * 100) : 0;

  function toggle() {
    if (!expanded) void loadPages(doc.id);
    setExpanded(!expanded);
  }

  return (
    <div className="border-b border-neutral-800 px-3 py-2.5">
      <button onClick={toggle} className="flex w-full items-center gap-2 text-left">
        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        {doc.kind === 'pdf' ? <FileText size={16} className="shrink-0 text-red-400" /> : <Image size={16} className="shrink-0 text-sky-400" />}
        <span className="truncate text-sm" title={doc.name}>
          {doc.name}
        </span>
      </button>

      <div className="mt-1.5 pl-6">
        <div className="flex items-center justify-between text-xs text-neutral-400">
          <span className={doc.status === 'failed' ? 'text-red-400' : ''}>{statusText(doc)}</span>
          {(doc.pagesFailed > 0 || doc.status === 'failed') && (
            <button onClick={() => retryFailed(doc.id)} className="flex items-center gap-1 text-amber-400 hover:text-amber-300">
              <RotateCw size={12} /> Retry failed
            </button>
          )}
        </div>
        {(doc.status === 'queued' || doc.status === 'processing') && (
          <div className="mt-1 h-1.5 overflow-hidden rounded bg-neutral-700">
            <div className="h-full bg-blue-500 transition-all" style={{ width: `${percent}%` }} />
          </div>
        )}

        {expanded && (
          <div className="mt-2 flex flex-wrap gap-1">
            {!pages || pages.length === 0 ? (
              <span className="text-xs text-neutral-500">Counting pages…</span>
            ) : (
              pages.map((page) => <PageTile key={page.id} page={page} isOpen={page.id === openPageId} />)
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const TILE_COLORS: Record<PageStatus, string> = {
  queued: 'bg-neutral-700 text-neutral-400',
  processing: 'bg-blue-600 text-white animate-pulse',
  retrying: 'bg-amber-600 text-white',
  done: 'bg-emerald-700 text-white hover:bg-emerald-600',
  failed: 'bg-red-700 text-white',
};

/** One small square per page, coloured by its status. A finished page opens on click. */
function PageTile({ page, isOpen }: { page: PageInfo; isOpen: boolean }) {
  const tooltip = `Page ${page.pageNumber}: ${page.status}` + (page.error ? ` (${page.error})` : '') + (page.workerId ? ` · ${page.workerId}` : '');
  return (
    <button
      title={tooltip}
      disabled={page.status !== 'done'}
      onClick={() => openPage(page)}
      className={`h-7 min-w-7 rounded px-1 text-[11px] tabular-nums ${TILE_COLORS[page.status]} ${isOpen ? 'ring-2 ring-white' : ''}`}
    >
      {page.pageNumber}
    </button>
  );
}

function statusText(doc: DocumentInfo) {
  if (doc.kind === 'image') return 'Image';
  const progress = `${doc.pagesDone}/${doc.pageCount} pages`;
  switch (doc.status) {
    case 'queued':
      return 'Waiting for a worker…';
    case 'processing':
      return doc.pageCount === null ? 'Counting pages…' : `Rendering ${progress}`;
    case 'done':
      return doc.pageCount === 1 ? '1 page' : `${doc.pageCount} pages`;
    case 'partial':
      return `${progress} · ${doc.pagesFailed} failed`;
    case 'failed':
      return doc.error ?? 'Failed';
  }
}
