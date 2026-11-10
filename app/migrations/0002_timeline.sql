CREATE TABLE timeline_versions (
  report_id TEXT NOT NULL REFERENCES reports(id),
  event_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision > 0),
  date_precision TEXT NOT NULL CHECK(date_precision IN ('day','month','year','unknown')),
  event_date TEXT NOT NULL,
  approximate INTEGER NOT NULL CHECK(approximate IN (0,1)),
  account TEXT NOT NULL,
  records TEXT NOT NULL DEFAULT '',
  interpretation TEXT NOT NULL DEFAULT '',
  correction_note TEXT NOT NULL DEFAULT '',
  saved_at TEXT NOT NULL,
  PRIMARY KEY(report_id,event_id,revision)
);
