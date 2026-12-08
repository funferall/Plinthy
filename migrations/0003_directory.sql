ALTER TABLE editions ADD COLUMN listed INTEGER NOT NULL DEFAULT 0;
CREATE INDEX editions_directory ON editions(listed, created_at DESC, uri DESC);

CREATE TABLE moderation_targets (
  target TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('did','record','edition','draft','stop')),
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
INSERT INTO moderation_targets SELECT target, kind, reason, created_at FROM blocks;
DROP TABLE blocks;
ALTER TABLE moderation_targets RENAME TO blocks;
