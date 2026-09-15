-- 0013: Past attendance lockout, Team Lead edit privileges, and automatic loss of pay guardrails

-- 1. Helper function to check if the current user is team lead of a given team
CREATE OR REPLACE FUNCTION public.is_team_lead_of(_team_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT _team_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.teams t
      WHERE t.id = _team_id
        AND t.lead_employee_id = public.current_employee_id()
    );
$$;

-- 2. Enhanced attendance editing permission check:
-- - HR / Admin: Global edit rights until payroll finalized/published
-- - Manager: Team-scoped edit rights until payroll finalized/published
-- - Team Lead: Direct report edit rights until payroll finalized/published
-- - Skip-level Manager: Override rights until payroll finalized/published
-- - Employee: Self-marking strictly restricted to CURRENT_DATE in Asia/Kolkata
CREATE OR REPLACE FUNCTION public.can_edit_attendance(_employee_id uuid, _entry_date date)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.employees e
    WHERE e.id = _employee_id
      AND (
        -- HR / Admin global authority
        public.has_role(auth.uid(), 'hr_admin')
        -- Manager authority across managed teams
        OR public.can_manage_team(e.team_id)
        -- Team Lead authority for assigned team
        OR public.is_team_lead_of(e.team_id)
        -- Skip-level manager authority
        OR public.can_override(_employee_id)
        -- Employee self-service: strictly today in Asia/Kolkata
        OR (
          e.user_id = auth.uid()
          AND _entry_date = (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date
        )
      )
      -- Disallow edits if the period is locked by a finalized or published payroll run
      AND NOT EXISTS (
        SELECT 1 FROM public.payroll_runs pr
        WHERE (pr.team_id IS NULL OR pr.team_id = e.team_id)
          AND _entry_date >= pr.period_start
          AND _entry_date <= pr.period_end
          AND pr.status IN ('finalized', 'published')
      )
  );
$$;

-- Overload for single-argument callers (defaults to current date in Asia/Kolkata)
CREATE OR REPLACE FUNCTION public.can_edit_attendance(_employee_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT public.can_edit_attendance(_employee_id, (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date);
$$;

-- 3. Replace attendance_entries RLS policies
DROP POLICY IF EXISTS "entries insertable by owner or manager" ON public.attendance_entries;
DROP POLICY IF EXISTS "entries updatable by owner or manager" ON public.attendance_entries;
DROP POLICY IF EXISTS "entries deletable by owner or manager" ON public.attendance_entries;

CREATE POLICY "entries insertable by authorized role"
ON public.attendance_entries FOR INSERT TO authenticated
WITH CHECK (public.can_edit_attendance(employee_id, date));

CREATE POLICY "entries updatable by authorized role"
ON public.attendance_entries FOR UPDATE TO authenticated
USING (public.can_edit_attendance(employee_id, date))
WITH CHECK (public.can_edit_attendance(employee_id, date));

CREATE POLICY "entries deletable by authorized role"
ON public.attendance_entries FOR DELETE TO authenticated
USING (public.can_edit_attendance(employee_id, date));
