-- 0054_is_admin_hr_only.sql
--
-- Audit finding N6. public.is_admin() was defined in 0000 as "HR admin OR manager". Migration 0016
-- stopped using it on the tables it audited, but 0050 (income tax engine) and 0051 (payouts and
-- general ledger) used it again. Through those policies any team manager could read every
-- employee's tax declaration and year-to-date tax, every payout batch and bank transaction and the
-- general ledger, and change tax declarations and payout batches. The app has no finance role and
-- nothing calls is_admin() from code; these tables are HR-only.
--
-- Redefining the function fixes every policy that uses it, and any that is added later.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_role(auth.uid(), 'hr_admin');
$$;

-- Two read policies leaned on the same function for legitimate manager visibility. Keep that, but
-- scoped to the manager's own people instead of the whole company.
DROP POLICY IF EXISTS "work patterns readable in scope" ON public.work_patterns;
CREATE POLICY "work patterns readable in scope" ON public.work_patterns
  FOR SELECT TO authenticated
  USING (public.is_admin() OR public.can_view_employee(employee_id));

DROP POLICY IF EXISTS "work session corrections readable by involved" ON public.work_session_corrections;
CREATE POLICY "work session corrections readable by involved" ON public.work_session_corrections
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR requested_by = public.current_employee_id()
    OR approver_id = public.current_employee_id()
    OR EXISTS (
      SELECT 1 FROM public.work_sessions s
      WHERE s.id = work_session_corrections.session_id
        AND public.can_view_employee(s.employee_id)
    )
  );
