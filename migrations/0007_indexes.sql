-- Indexes to eliminate full table/brand scans driving D1 rows_read.
-- mention_brand_at matches mentionsSince() filter and ORDER BY coalesce(published_at, found_at) DESC.
CREATE INDEX IF NOT EXISTS mention_brand_at ON mention (brand_id, coalesce(published_at, found_at) DESC);
-- mention_brand_untagged covers untagged() polling (tagged = 0) in O(untagged) rows.
CREATE INDEX IF NOT EXISTS mention_brand_untagged ON mention (brand_id, id DESC) WHERE tagged = 0;
-- notice_ws_kind_sent lets noticeStats() count recent notices and fetch latest in O(recent) + O(1).
CREATE INDEX IF NOT EXISTS notice_ws_kind_sent ON notice (workspace_id, kind, sent_at DESC);
-- finding indexes for unseen(), buildReport(), dislikedKinds(), and nudgeHeld().
CREATE INDEX IF NOT EXISTS finding_brand_created ON finding (brand_id, created_at DESC);
CREATE INDEX IF NOT EXISTS finding_ws_created ON finding (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS finding_undelivered ON finding (created_at DESC) WHERE delivered_at IS NULL AND to_text = 0;
