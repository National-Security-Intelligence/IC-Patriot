PRAGMA foreign_keys = ON;
CREATE TABLE reports (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft',
  draft TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  lock_token TEXT, lock_until TEXT
);
CREATE TABLE messages (
  id TEXT PRIMARY KEY, report_id TEXT NOT NULL REFERENCES reports(id),
  role TEXT NOT NULL CHECK(role IN ('user','assistant')),
  content TEXT NOT NULL, sources TEXT NOT NULL DEFAULT '[]',
  metadata TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
);
CREATE INDEX messages_report ON messages(report_id, created_at);
CREATE TABLE revisions (
  id TEXT PRIMARY KEY, report_id TEXT NOT NULL REFERENCES reports(id),
  revision INTEGER NOT NULL, content TEXT NOT NULL, author TEXT NOT NULL,
  note TEXT NOT NULL, sources TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL,
  UNIQUE(report_id, revision)
);
CREATE TABLE feedback (
  id TEXT PRIMARY KEY, report_id TEXT NOT NULL REFERENCES reports(id),
  scope TEXT NOT NULL CHECK(scope IN ('report','shared')),
  content TEXT NOT NULL, reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','revoked')),
  reviewer TEXT, created_at TEXT NOT NULL, reviewed_at TEXT,
  revision INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX feedback_scope ON feedback(scope, status, report_id);
CREATE TABLE review_events (
  id TEXT PRIMARY KEY, report_id TEXT NOT NULL REFERENCES reports(id),
  target_id TEXT NOT NULL, decision TEXT NOT NULL, reviewer TEXT NOT NULL,
  note TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE sources (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, section TEXT NOT NULL,
  text TEXT NOT NULL, url TEXT NOT NULL, retrieved_at TEXT NOT NULL,
  sha256 TEXT NOT NULL, source_type TEXT NOT NULL
);
CREATE VIRTUAL TABLE sources_fts USING fts5(id UNINDEXED, title, section, text, tokenize='porter unicode61');
CREATE VIRTUAL TABLE feedback_fts USING fts5(id UNINDEXED, content, tokenize='porter unicode61');
CREATE TRIGGER feedback_insert AFTER INSERT ON feedback BEGIN
  INSERT INTO feedback_fts(id,content) VALUES (new.id,new.content);
END;
CREATE TRIGGER feedback_update AFTER UPDATE OF content ON feedback BEGIN
  DELETE FROM feedback_fts WHERE id=old.id;
  INSERT INTO feedback_fts(id,content) VALUES (new.id,new.content);
END;
