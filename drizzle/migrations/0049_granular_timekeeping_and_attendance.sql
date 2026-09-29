-- -----------------------------------------------------------------------------
-- 0049. Granular Timekeeping, Multi-Punch, Shift Rostering & Corrections
-- -----------------------------------------------------------------------------

-- 1. Multi-Punch & Missing Punch Flags on work_sessions
ALTER TABLE public.work_sessions
  ADD COLUMN IF NOT EXISTS punch_sequence INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS is_missing_punch BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS exception_resolved BOOLEAN NOT NULL DEFAULT false;

-- Update unique constraint to allow multiple punches per day (Option A)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'work_sessions_employee_date_unique'
  ) THEN
    ALTER TABLE public.work_sessions DROP CONSTRAINT work_sessions_employee_date_unique;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'work_sessions_employee_date_punch_unique'
  ) THEN
    ALTER TABLE public.work_sessions
      ADD CONSTRAINT work_sessions_employee_date_punch_unique
      UNIQUE (employee_id, date, punch_sequence);
  END IF;
END $$;

-- 2. Work Session Corrections Table (Immutable Audit Trail)
CREATE TABLE IF NOT EXISTS public.work_session_corrections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.work_sessions(id) ON DELETE CASCADE,
  requested_check_in TIMESTAMPTZ DEFAULT NULL,
  requested_check_out TIMESTAMPTZ DEFAULT NULL,
  requested_break_minutes INTEGER DEFAULT 0,
  reason TEXT NOT NULL,
  requested_by UUID NOT NULL REFERENCES public.employees(id),
  approver_id UUID REFERENCES public.employees(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS idx_work_session_corrections_session
  ON public.work_session_corrections (session_id);

CREATE INDEX IF NOT EXISTS idx_work_session_corrections_status
  ON public.work_session_corrections (status);

ALTER TABLE public.work_session_corrections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "work session corrections readable by involved" ON public.work_session_corrections;
CREATE POLICY "work session corrections readable by involved" ON public.work_session_corrections
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR requested_by = public.current_employee_id()
    OR approver_id = public.current_employee_id()
  );

GRANT ALL ON public.work_session_corrections TO service_role;
GRANT SELECT, INSERT ON public.work_session_corrections TO authenticated;

-- 3. Flexible Work Patterns Table
CREATE TABLE IF NOT EXISTS public.work_patterns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  pattern_type TEXT NOT NULL DEFAULT 'standard' CHECK (pattern_type IN ('standard', 'compressed_4x10', 'compressed_9_80', 'flex_core', 'custom')),
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to DATE DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_work_patterns_employee_dates
  ON public.work_patterns (employee_id, effective_from);

ALTER TABLE public.work_patterns ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "work patterns readable in scope" ON public.work_patterns;
CREATE POLICY "work patterns readable in scope" ON public.work_patterns
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR employee_id = public.current_employee_id()
  );

GRANT ALL ON public.work_patterns TO service_role;
GRANT SELECT ON public.work_patterns TO authenticated;

-- 4. Overtime, Night Premium & Rounding Parameters in salary_rules
ALTER TABLE public.salary_rules
  ADD COLUMN IF NOT EXISTS ot_daily_threshold_hours NUMERIC DEFAULT 9.0,
  ADD COLUMN IF NOT EXISTS ot_weekly_threshold_hours NUMERIC DEFAULT 48.0,
  ADD COLUMN IF NOT EXISTS ot_multiplier NUMERIC DEFAULT 2.0,
  ADD COLUMN IF NOT EXISTS night_shift_start TIME DEFAULT '22:00:00',
  ADD COLUMN IF NOT EXISTS night_shift_end TIME DEFAULT '06:00:00',
  ADD COLUMN IF NOT EXISTS night_premium_multiplier NUMERIC DEFAULT 1.25,
  ADD COLUMN IF NOT EXISTS rounding_rule TEXT DEFAULT 'quarter_nearest',
  ADD COLUMN IF NOT EXISTS rounding_threshold_minutes INTEGER DEFAULT 15;

-- 5. Attendance codes for Sick, Annual and Unpaid Leave, and Absent
--
-- Columns are the real ones on attendance_codes (short_code, payroll_treatment, archived); an
-- earlier draft of this statement used code / treatment / is_active, which do not exist, so the
-- migration could not be replayed. Treatments follow the convention already in use: paid leave
-- that draws a balance is 'leave_deduction' (as SL is configured today), and 'paid_leave' is not
-- a treatment payroll recognises. DO NOTHING rather than DO UPDATE so re-running this never
-- overwrites a label, weight or treatment HR has customised, nor un-archives a retired code.
INSERT INTO public.attendance_codes (short_code, label, day_weight, payroll_treatment, self_punchable, archived, color)
VALUES
  ('SL', 'Sick Leave', 1.0, 'leave_deduction', false, false, '#ef4444'),
  ('AL', 'Annual Leave', 1.0, 'leave_deduction', false, false, '#3b82f6'),
  ('UL', 'Unpaid Leave', 1.0, 'unpaid_loss_of_pay', false, false, '#6b7280'),
  ('ABS', 'Absent', 1.0, 'unpaid_loss_of_pay', false, false, '#dc2626')
ON CONFLICT (short_code) DO NOTHING;
