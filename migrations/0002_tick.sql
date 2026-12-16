-- Background schedule without Cron Triggers (the account has no cron slots left).
-- One row holds the current link of a self-rescheduling queue chain. Each tick swaps the token
-- before enqueueing the next, so a duplicate or stale tick changes nothing and only one chain runs.
CREATE TABLE tick (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  token TEXT NOT NULL,               -- the only tick message allowed to run next
  due_at INTEGER NOT NULL,           -- epoch ms when that tick should run; long past due means the chain died
  digest_day TEXT NOT NULL DEFAULT '' -- UTC date of the last daily brief
);
