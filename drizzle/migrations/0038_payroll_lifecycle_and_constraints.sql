-- Migration 0035: Payroll lifecycle, freshness input hash, manual deductions tracking, and constraints
--
-- F33: Ensure calculated_at column exists on payroll_runs
-- F22: input_hash on payroll_runs to guard against attendance/salary deletions and mutations after calculate
-- F34: manual_deductions jsonb on payslips to isolate explicit HR overrides from auto-computed statutory deductions
-- F24: Constraints preventing duplicate or overlapping payroll runs
-- F1: day_weight per attendance code so Payroll Treatment can carry a configured day weight, not just the
--     hard-coded HCL=0.5; items_requiring_attention records codes calculate had to backfill (decision D2)

ALTER TABLE public.payroll_runs
  ADD COLUMN IF NOT EXISTS calculated_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS input_hash TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS items_requiring_attention JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.payslips
  ADD COLUMN IF NOT EXISTS manual_deductions JSONB DEFAULT NULL;

ALTER TABLE public.attendance_codes
  ADD COLUMN IF NOT EXISTS day_weight NUMERIC(3, 2) DEFAULT NULL;

UPDATE public.attendance_codes SET day_weight = 0.5 WHERE short_code = 'HCL' AND day_weight IS NULL;

-- D2: new codes with no explicit Payroll Treatment should default to
-- Unpaid Loss of Pay (safe default), not Paid Working (the column's
-- original default from migration 0018, before this decision existed).
ALTER TABLE public.attendance_codes
  ALTER COLUMN payroll_treatment SET DEFAULT 'unpaid_loss_of_pay';

-- F24: Prevent duplicate / overlapping payroll runs
CREATE EXTENSION IF NOT EXISTS btree_gist;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_no_overlap'
  ) THEN
    ALTER TABLE public.payroll_runs
      ADD CONSTRAINT payroll_runs_no_overlap
      EXCLUDE USING gist (
        coalesce(team_id, '00000000-0000-0000-0000-000000000000'::uuid) WITH =,
        daterange(period_start, period_end, '[]') WITH &&
      );
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Exclusion constraint on payroll_runs skipped: %', SQLERRM;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS payroll_runs_org_exact_unique_idx
  ON public.payroll_runs (period_start, period_end) WHERE team_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS payroll_runs_team_exact_unique_idx
  ON public.payroll_runs (team_id, period_start, period_end) WHERE team_id IS NOT NULL;
