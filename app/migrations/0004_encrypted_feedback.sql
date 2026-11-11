-- Case-derived guidance is encrypted and ranked in memory after account authorization.
-- Public policy passages retain the separate FTS index.
DROP TRIGGER feedback_insert;
DROP TRIGGER feedback_update;
DROP TABLE feedback_fts;
