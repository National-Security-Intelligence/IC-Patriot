ALTER TABLE auth_sessions ADD COLUMN verification_due_at INTEGER NOT NULL DEFAULT 0;
