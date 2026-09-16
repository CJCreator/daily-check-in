-- 0014: Confine attendance_codes write privileges exclusively to hr_admin
-- Resolves legacy 0000 gap where public.is_admin() permitted manager write access to org-wide codes.

DROP POLICY IF EXISTS "codes managed by admins" ON public.attendance_codes;

CREATE POLICY "codes managed by hr admin"
ON public.attendance_codes
FOR ALL TO authenticated
USING (public.has_role(auth.uid(), 'hr_admin'))
WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));
