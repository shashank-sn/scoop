-- Cached report synthesis (src/synthesize.ts): the decision model's ranking plus the written bottom line and play,
-- built in a queue job after each full scan so a report asked for in chat comes back fully written and fast.
-- key changes when the findings or headline numbers change; a miss falls back to a quick in-turn synthesis.
CREATE TABLE synth (
  brand_id INTEGER PRIMARY KEY,
  key TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
