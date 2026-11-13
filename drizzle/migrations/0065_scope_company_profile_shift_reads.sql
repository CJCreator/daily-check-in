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