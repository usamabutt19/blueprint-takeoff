-- Runs every time the server starts. IF NOT EXISTS makes that safe.

CREATE TABLE IF NOT EXISTS documents (
  id            uuid PRIMARY KEY,
  name          text NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('pdf', 'image')),
  status        text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'done', 'partial', 'failed')),
  file_path     text NOT NULL,          -- inside the data folder, e.g. uploads/<id>.pdf
  page_count    integer,                -- unknown until a worker has opened the PDF
  pages_done    integer NOT NULL DEFAULT 0,
  pages_failed  integer NOT NULL DEFAULT 0,
  error         text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pages (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id   uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  page_number   integer NOT NULL,
  status        text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'retrying', 'done', 'failed')),
  attempts      integer NOT NULL DEFAULT 0,
  error         text,
  worker_id     text,                   -- which worker rendered it
  image_path    text,                   -- e.g. pages/<document id>/3.png
  width         integer,
  height        integer,
  calibration   jsonb,                  -- the scale, see shared/types.ts
  UNIQUE (document_id, page_number)     -- the same page can never be created twice
);

CREATE TABLE IF NOT EXISTS shapes (
  id            uuid PRIMARY KEY,
  page_id       uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  type          text NOT NULL CHECK (type IN ('length', 'area')),
  points        jsonb NOT NULL,         -- [{"x": 10, "y": 20}, ...] in image pixels
  label         text NOT NULL DEFAULT '',
  color         text NOT NULL,
  source        text NOT NULL DEFAULT 'user' CHECK (source IN ('user', 'mcp')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS shapes_page_id_idx ON shapes (page_id);
