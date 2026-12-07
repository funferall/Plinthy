-- Plinthy's own backlink index: which published exhibitions reference which source records.
CREATE TABLE editions (
  uri TEXT PRIMARY KEY,          -- at://did/collection/rkey
  did TEXT NOT NULL,
  collection TEXT NOT NULL,
  rkey TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  indexed_at TEXT NOT NULL
);
CREATE INDEX editions_did ON editions(did, collection);

CREATE TABLE refs (
  subject TEXT NOT NULL,         -- at:// URI of the exhibited work
  edition_uri TEXT NOT NULL,
  stop INTEGER NOT NULL,         -- first stop (0-based) that shows the work
  PRIMARY KEY (subject, edition_uri)
);
CREATE INDEX refs_edition ON refs(edition_uri);

CREATE TABLE state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
