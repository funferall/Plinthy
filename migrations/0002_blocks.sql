-- Site moderation: things Plinthy will not show, whatever their owners publish.
CREATE TABLE blocks (
  target TEXT PRIMARY KEY,       -- a DID, an at:// record URI, an edition "did~rkey", or a draft-link SHA-256
  kind TEXT NOT NULL CHECK (kind IN ('did', 'record', 'edition', 'draft')),
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
