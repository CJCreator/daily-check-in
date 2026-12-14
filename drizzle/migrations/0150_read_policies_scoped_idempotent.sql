-- Scope company profile and shift settings reads to employees and HR.
--
-- Intent (copied from 0065_scope_company_profile_shift_reads.sql, which the migration runner
-- skips): company_profile and work_shift_settings were readable by every authenticated user,
-- including people with no employee record. Only employees, and HR admins, may read them.
--
-- This file converges whether or not 0065 already ran: every policy is dropped before it is
-- created, and the earlier open policies (USING (true)) are dropped by name.

DROP POLICY IF EXISTS "company profile readable by all authenticated" ON public.company_profile;
DROP POLICY IF EXISTS "company profile readable by employees" ON public.company_profile;
CREATE POLICY "company profile readable by employees" ON public.company_profile
  FOR SELECT TO authenticated
  USING (public.current_employee_id() IS NOT NULL OR public.has_role(auth.uid(), 'hr_admin'::app_role));

DROP POLICY IF EXISTS "Everyone can read shift settings" ON public.work_shift_settings;
DROP POLICY IF EXISTS "Employees can read shift settings" ON public.work_shift_settings;
CREATE POLICY "Employees can read shift settings" ON public.work_shift_settings
  FOR SELECT TO authenticated
  USING (public.current_employee_id() IS NOT NULL OR public.has_role(auth.uid(), 'hr_admin'::app_role));
