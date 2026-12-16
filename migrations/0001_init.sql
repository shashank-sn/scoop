-- Scoop storage. One workspace per Keiki conversation: a group chat shares one workspace,
-- so a whole team reads and corrects the same brand without accounts.

CREATE TABLE workspace (
  id TEXT PRIMARY KEY,               -- Keiki conversationId
  agent_id TEXT NOT NULL,            -- Keiki agent, for proactive notices
  alerts TEXT NOT NULL DEFAULT 'urgent', -- urgent (text me when it matters) | daily | weekly | off
  notes TEXT NOT NULL DEFAULT '[]',  -- JSON array: things they told Scoop to remember (name, tone, goals)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- The brand Scoop watches, as the user confirmed it.
CREATE TABLE brand (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  name TEXT NOT NULL,
  url TEXT,
  sells TEXT,
  buyer TEXT,
  competitors TEXT NOT NULL DEFAULT '[]',   -- JSON array of names
  confirmed INTEGER NOT NULL DEFAULT 0,
  last_scan_at TEXT,
  last_ai_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (workspace_id, name)
);

-- Hidden search queries Scoop derives from the brand. The user never manages these.
CREATE TABLE query (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  brand_id INTEGER NOT NULL REFERENCES brand(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  about TEXT NOT NULL,               -- brand | competitor:<name> | category
  UNIQUE (brand_id, text)
);

CREATE TABLE mention (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
  brand_id INTEGER NOT NULL,
  about TEXT NOT NULL,               -- copied from the query that found it
  source TEXT NOT NULL,              -- reddit | news | web | x
  url TEXT NOT NULL,
  title_key TEXT NOT NULL,           -- normalized title, catches syndicated copies
  title TEXT NOT NULL,
  snippet TEXT,
  author TEXT,
  published_at TEXT,
  found_at TEXT NOT NULL DEFAULT (datetime('now')),
  tagged INTEGER NOT NULL DEFAULT 0,
  relevant INTEGER,                  -- 1 if it is really about this brand, a rival or the buyer's problem
  sentiment TEXT,                    -- positive | negative | neutral | mixed
  emotion TEXT,                      -- joy | trust | anger | fear | sadness | surprise | none
  intent TEXT,                       -- asking | complaining | switching | recommending | comparing | announcing | other
  theme TEXT,                        -- short label like "pricing", "support speed", "AI quality"
  voice TEXT,                        -- customer | prospect | competitor | press | creator | vendor | unknown
  corrected INTEGER NOT NULL DEFAULT 0,
  UNIQUE (workspace_id, url),
  UNIQUE (workspace_id, title_key)
);
CREATE INDEX mention_brand_found ON mention (brand_id, found_at);

-- Findings Scoop has written. Detection keys stop the same shift being reported twice.
CREATE TABLE finding (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
  brand_id INTEGER NOT NULL,
  key TEXT NOT NULL,                 -- kind:about:theme:day
  kind TEXT NOT NULL,                -- theme_shift | sentiment_drop | switching | rival_move | praise
  body TEXT NOT NULL,                -- the text sent: what / why / do, with links
  evidence TEXT NOT NULL,            -- JSON array of mention ids
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  delivered_at TEXT,
  message_id TEXT,                   -- Keiki message id, to map tapbacks back
  rating INTEGER,                    -- +1 like, -1 dislike
  UNIQUE (brand_id, key)
);

CREATE TABLE usage (
  workspace_id TEXT NOT NULL,
  month TEXT NOT NULL,
  monid_calls INTEGER NOT NULL DEFAULT 0,
  monid_usd REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, month)
);

-- AEO/GEO: what AI answer engines say when a buyer asks a category question.
CREATE TABLE ai_answer (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  brand_id INTEGER NOT NULL,
  engine TEXT NOT NULL,              -- chatgpt | perplexity | google_ai_overview
  question TEXT NOT NULL,
  named TEXT NOT NULL,               -- JSON array of tracked names in order of first mention
  others TEXT NOT NULL DEFAULT '[]', -- JSON array of other brands the engine named (ChatGPT only)
  url TEXT,                          -- where a person can check the answer, or its first cited source
  excerpt TEXT,
  run_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ai_answer_brand ON ai_answer (brand_id, run_at);
