-- Weekly report consent and proactive alerts.
-- report_status: whether they answered the weekly report question. unasked | asked | on | off.
--   unasked and asked both send at the default slot (they were told it in the plan bubble); off never sends.
-- report_day / report_hour: the weekly slot in their local time (0 = Sunday). Default Monday 9am.
-- paused_until: "pause" stops every text Scoop starts until this UTC time.
ALTER TABLE workspace ADD COLUMN report_status TEXT NOT NULL DEFAULT 'unasked';
ALTER TABLE workspace ADD COLUMN report_day INTEGER NOT NULL DEFAULT 1;
ALTER TABLE workspace ADD COLUMN report_hour INTEGER NOT NULL DEFAULT 9;
ALTER TABLE workspace ADD COLUMN paused_until TEXT;
-- to_text: 1 once a finding is due to be texted (a scan they asked for, or picked as an alert). Findings from
-- background scans stay 0 and live on the report page unless an alert picks them, so a reply never drags old ones.
-- score: the decision model's probability that the team should act on it this week (null until scored).
ALTER TABLE finding ADD COLUMN to_text INTEGER NOT NULL DEFAULT 0;
ALTER TABLE finding ADD COLUMN score REAL;
-- Workspaces set up before this were told about the Monday report during onboarding: count that as asked,
-- so they don't get the onboarding plan question on their next "check now".
UPDATE workspace SET report_status = 'asked' WHERE id IN (SELECT workspace_id FROM brand WHERE confirmed = 1);
