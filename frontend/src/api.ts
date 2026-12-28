import type { Calibration, DocumentInfo, PageInfo, ServerEvent, Shape } from '@shared/types';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, options);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

function sendJson(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

export const listDocuments = () => request<DocumentInfo[]>('/api/documents');

export const getDocument = (id: string) => request<{ document: DocumentInfo; pages: PageInfo[] }>(`/api/documents/${id}`);

export function uploadFiles(files: File[]) {
  const form = new FormData();
  for (const file of files) form.append('files', file);
  return request<{ documents: DocumentInfo[]; rejected: string[] }>('/api/documents', { method: 'POST', body: form });
}

export const retryFailed = (documentId: string) =>
  request<{ requeued: number }>(`/api/documents/${documentId}/retry`, { method: 'POST' });

export const pageImageUrl = (pageId: string) => `/api/pages/${pageId}/image`;

export const setCalibration = (pageId: string, body: Omit<Calibration, 'metersPerPixel'>) =>
  request<PageInfo>(`/api/pages/${pageId}/calibration`, sendJson('PUT', body));

export const listShapes = (pageId: string) => request<Shape[]>(`/api/pages/${pageId}/shapes`);

export const createShape = (pageId: string, shape: Omit<Shape, 'pageId' | 'source'>) =>
  request<Shape>(`/api/pages/${pageId}/shapes`, sendJson('POST', shape));

export const renameShape = (id: string, label: string) => request<Shape>(`/api/shapes/${id}`, sendJson('PATCH', { label }));

export const deleteShape = (id: string) => request<void>(`/api/shapes/${id}`, { method: 'DELETE' });

/** Live updates from the server (Server-Sent Events). Returns a function that disconnects. */
export function listenToServer(onEvent: (event: ServerEvent) => void, onConnect: () => void) {
  const source = new EventSource('/api/events');
  source.onopen = onConnect;
  source.onmessage = (message) => onEvent(JSON.parse(message.data));
  return () => source.close();
}
