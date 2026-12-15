-- 0147: reference-table reads without the hr_admin role literal.
--
-- 0077 let signed-in employees and the hr_admin role read locations and document_types, by naming
-- hr_admin in the policy. 0143 removed the same wording from the permission tables; these two
-- were missed. Reads now need a current employee record, the same rule as 0077's first branch.
-- hr_admin users who have no employee record lose these two reads.
DROP POLICY IF EXISTS "locations readable by employees" ON public.locations;
CREATE POLICY "locations readable by employees" ON public.locations
  FOR SELECT TO authenticated
  USING (public.current_employee_id() IS NOT NULL);

DROP POLICY IF EXISTS "document types readable by employees" ON public.document_types;
CREATE POLICY "document types readable by employees" ON public.document_types
  FOR SELECT TO authenticated
  USING (public.current_employee_id() IS NOT NULL);
