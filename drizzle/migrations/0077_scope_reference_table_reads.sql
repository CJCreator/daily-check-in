DROP POLICY IF EXISTS "document types readable by signed-in users" ON public.document_types;
DROP POLICY IF EXISTS "document types readable by employees" ON public.document_types;
CREATE POLICY "document types readable by employees" ON public.document_types FOR SELECT TO authenticated
USING (public.current_employee_id() IS NOT NULL OR public.has_role(auth.uid(), 'hr_admin'::public.app_role));

DROP POLICY IF EXISTS "role permissions readable" ON public.role_permissions;
DROP POLICY IF EXISTS "role permissions readable by employees" ON public.role_permissions;
CREATE POLICY "role permissions readable by employees" ON public.role_permissions FOR SELECT TO authenticated
USING (public.current_employee_id() IS NOT NULL OR public.has_role(auth.uid(), 'hr_admin'::public.app_role));

DROP POLICY IF EXISTS "permissions readable" ON public.permissions;
DROP POLICY IF EXISTS "permissions readable by employees" ON public.permissions;
CREATE POLICY "permissions readable by employees" ON public.permissions FOR SELECT TO authenticated
USING (public.current_employee_id() IS NOT NULL OR public.has_role(auth.uid(), 'hr_admin'::public.app_role));

DROP POLICY IF EXISTS "locations readable by signed-in users" ON public.locations;
DROP POLICY IF EXISTS "locations readable by employees" ON public.locations;
CREATE POLICY "locations readable by employees" ON public.locations FOR SELECT TO authenticated
USING (public.current_employee_id() IS NOT NULL OR public.has_role(auth.uid(), 'hr_admin'::public.app_role));