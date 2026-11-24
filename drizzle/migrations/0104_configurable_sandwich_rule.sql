-- 0104: Configurable sandwich rule for leave policies
--
-- Adds sandwich_rule_enabled to leave_rules so organizations and teams can configure
-- whether intervening week-offs and company holidays between approved leave dates
-- are treated as deducted leave days rather than paid rest days.

ALTER TABLE public.leave_rules
ADD COLUMN IF NOT EXISTS sandwich_rule_enabled boolean NOT NULL DEFAULT false;
