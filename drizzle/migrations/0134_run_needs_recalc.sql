-- 0134: a draft payroll run can be marked "needs recalculation" when attendance
-- is corrected after the run was calculated. Code works before and after this runs.
ALTER TABLE public.payroll_runs
  ADD COLUMN IF NOT EXISTS needs_recalc boolean NOT NULL DEFAULT false;
