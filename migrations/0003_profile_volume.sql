-- Onboarding profile and alert volume.
-- profile: what Scoop learned by talking to them (name, role, edge over rivals, who they lose deals to,
-- what keeps them up at night), as JSON. tz: IANA time zone for quiet hours and the morning report.
-- notice: every proactive text Scoop starts, so it can keep to a daily cap.
ALTER TABLE workspace ADD COLUMN profile TEXT NOT NULL DEFAULT '{}';
ALTER TABLE workspace ADD COLUMN tz TEXT;
CREATE TABLE notice (
  id INTEGER PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  kind TEXT NOT NULL,          -- alert | report
  result TEXT,                 -- what Keiki said
  sent_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX notice_ws_time ON notice (workspace_id, sent_at);
