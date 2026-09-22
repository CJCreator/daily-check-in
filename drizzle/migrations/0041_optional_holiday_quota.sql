-- 0041_optional_holiday_quota.sql
-- F40 (decision D5): "Optional holidays: approval and quota? Approval
-- through the normal chain; quota is configurable in Leave Rules, default
-- 2 per year; only real claims count toward it." The quota was previously
-- hard-coded to 2 in application code with no way for HR to change it.
-- (It lives on company_profile rather than leave_rules because leave_rules
-- rows are always scoped to a specific attendance code, and an optional
-- holiday claim isn't itself a distinct leave code with its own ledger —
-- it's a claim against whichever approval-required code HR has configured
-- to receive it. HR still configures it from the Settings/Leave Rules
-- surface; the quota just isn't stored in the leave_rules table.)
ALTER TABLE public.company_profile
  ADD COLUMN IF NOT EXISTS optional_holiday_quota integer NOT NULL DEFAULT 2;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'optional_holiday_quota_non_negative'
  ) THEN
    ALTER TABLE public.company_profile
      ADD CONSTRAINT optional_holiday_quota_non_negative CHECK (optional_holiday_quota >= 0);
  END IF;
END $$;
