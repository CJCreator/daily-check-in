-- Scoped management helpers -------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_manage_team(_team_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT public.has_role(auth.uid(), 'hr_admin')
    OR (
      _team_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.manager_teams mt
        WHERE mt.team_id = _team_id
          AND mt.manager_employee_id = public.current_employee_id()
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.can_manage_employee(_employee_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT public.has_role(auth.uid(), 'hr_admin')
    OR EXISTS (
      SELECT 1 FROM public.employees e
      WHERE e.id = _employee_id AND public.can_manage_team(e.team_id)
    );
$$;

-- Attendance may be edited by the person themself, the team's manager, or HR.
-- Team leads can view but never write.
CREATE OR REPLACE FUNCTION public.can_edit_attendance(_employee_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT public.has_role(auth.uid(), 'hr_admin')
    OR EXISTS (
      SELECT 1 FROM public.employees e
      WHERE e.id = _employee_id
        AND (e.user_id = auth.uid() OR public.can_manage_team(e.team_id))
    );
$$;

-- Employees ------------------------------------------------------------------
DROP POLICY IF EXISTS "employees managed by admins" ON public.employees;

CREATE POLICY "employees insertable in managed scope"
ON public.employees FOR INSERT TO authenticated
WITH CHECK (public.can_manage_team(team_id));

CREATE POLICY "employees updatable in managed scope"
ON public.employees FOR UPDATE TO authenticated
USING (public.can_manage_employee(id))
WITH CHECK (public.can_manage_team(team_id));

CREATE POLICY "employees deletable in managed scope"
ON public.employees FOR DELETE TO authenticated
USING (public.can_manage_employee(id));

-- Teams ----------------------------------------------------------------------
DROP POLICY IF EXISTS "teams managed by admins" ON public.teams;

CREATE POLICY "teams managed by hr admin"
ON public.teams FOR ALL TO authenticated
USING (public.has_role(auth.uid(), 'hr_admin'))
WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));

CREATE POLICY "teams updatable by their manager"
ON public.teams FOR UPDATE TO authenticated
USING (public.can_manage_team(id))
WITH CHECK (public.can_manage_team(id));

-- Attendance entries ---------------------------------------------------------
DROP POLICY IF EXISTS "entries insertable in scope" ON public.attendance_entries;
DROP POLICY IF EXISTS "entries updatable in scope" ON public.attendance_entries;
DROP POLICY IF EXISTS "entries deletable in scope" ON public.attendance_entries;

CREATE POLICY "entries insertable by owner or manager"
ON public.attendance_entries FOR INSERT TO authenticated
WITH CHECK (public.can_edit_attendance(employee_id));

CREATE POLICY "entries updatable by owner or manager"
ON public.attendance_entries FOR UPDATE TO authenticated
USING (public.can_edit_attendance(employee_id))
WITH CHECK (public.can_edit_attendance(employee_id));

CREATE POLICY "entries deletable by owner or manager"
ON public.attendance_entries FOR DELETE TO authenticated
USING (public.can_edit_attendance(employee_id));

-- Approval chains are HR / Admin only ----------------------------------------
DROP POLICY IF EXISTS "chains managed by admins" ON public.approval_chains;
DROP POLICY IF EXISTS "chain stages managed by admins" ON public.approval_chain_stages;

CREATE POLICY "chains managed by hr admin"
ON public.approval_chains FOR ALL TO authenticated
USING (public.has_role(auth.uid(), 'hr_admin'))
WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));

CREATE POLICY "chain stages managed by hr admin"
ON public.approval_chain_stages FOR ALL TO authenticated
USING (public.has_role(auth.uid(), 'hr_admin'))
WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));

-- Salary must not be reachable by the anonymous role either -------------------
REVOKE SELECT (base_salary), INSERT (base_salary), UPDATE (base_salary)
ON public.employees FROM anon;
