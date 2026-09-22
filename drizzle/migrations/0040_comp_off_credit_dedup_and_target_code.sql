-- 0040_comp_off_credit_dedup_and_target_code.sql
-- F29: comp-off crediting was check-then-act against an audit_logs marker
-- (two concurrent punches could both pass the check and both credit; the
-- marker write itself could silently fail per F5's bug class) and picked
-- "whichever of CCL/CO happens to come back first" as the credit target.

-- A real unique constraint, not a race-prone check-then-act read: the
-- second concurrent credit attempt for the same (employee, date) now fails
-- at the database with 23505 instead of both succeeding.
CREATE TABLE IF NOT EXISTS public.comp_off_credits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  date date NOT NULL,
  code_id uuid NOT NULL REFERENCES public.attendance_codes(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, date)
);

GRANT SELECT ON public.comp_off_credits TO authenticated;
GRANT ALL ON public.comp_off_credits TO service_role;
ALTER TABLE public.comp_off_credits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "comp off credits readable by self or hr" ON public.comp_off_credits;
CREATE POLICY "comp off credits readable by self or hr" ON public.comp_off_credits
  FOR SELECT TO authenticated USING (public.can_view_employee(employee_id));

-- Which attendance code a comp-off credit is posted to is now an explicit,
-- HR-configured flag on attendance_codes, not "the first of CCL/CO the
-- query happens to return". Backfilled to the existing CCL code (the code
-- ADR-0019/attendance.ts already treat as the comp-off leave type) so
-- behaviour is unchanged until HR picks a different code.
ALTER TABLE public.attendance_codes
  ADD COLUMN IF NOT EXISTS is_comp_off_credit_target boolean NOT NULL DEFAULT false;

UPDATE public.attendance_codes
SET is_comp_off_credit_target = true
WHERE short_code = 'CCL'
  AND NOT EXISTS (
    SELECT 1 FROM public.attendance_codes WHERE is_comp_off_credit_target = true
  );

-- At most one target code at a time (crediting logic picks a single row).
CREATE UNIQUE INDEX IF NOT EXISTS attendance_codes_single_comp_off_target_idx
  ON public.attendance_codes ((is_comp_off_credit_target))
  WHERE is_comp_off_credit_target = true;
