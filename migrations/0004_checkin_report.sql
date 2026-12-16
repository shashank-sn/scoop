-- Check-in: one friendly nudge when they go quiet on an onboarding question (src/checkin.ts).
-- token: the only delayed check-in job allowed to fire; any reply from them clears it. 'sent' once it went out.
-- sent_at: set once, so a conversation gets at most one nudge.
CREATE TABLE checkin (
  workspace_id TEXT PRIMARY KEY,
  token TEXT,
  due_at INTEGER,
  sent_at TEXT
);

-- Reports as links: a frozen snapshot of the numbers, served at /r/<id> (src/page.ts).
-- id is 128 random bits, so a link can't be guessed; anyone holding the link can read it.
CREATE TABLE report (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  brand_id INTEGER NOT NULL,
  data TEXT NOT NULL,                -- JSON ReportData
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX report_ws ON report (workspace_id, created_at);
