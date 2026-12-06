-- 0143: Security fixes found by the integration suite (real-db-role-grants, function-exposure).
--
-- (a) Permission catalogue reads. 0077 added "... readable by employees" policies that name the
--     hr_admin role. 0103 scoped role_permissions to roles.assign holders and the caller's own roles,
--     but the 0077 policy still exists and Postgres ORs permissive policies, so every employee could
--     read the whole role_permissions table. Drop it. permissions (the key catalogue) stays readable by
--     signed-in users, as 0103 intends, without the hr_admin literal.
DROP POLICY IF EXISTS "role permissions readable by employees" ON public.role_permissions;

DROP POLICY IF EXISTS "permissions readable by employees" ON public.permissions;
CREATE POLICY "permissions readable by signed-in users" ON public.permissions
  FOR SELECT TO authenticated
  USING (auth.uid() IS NOT NULL);

-- (b) Trigger functions must not be callable by browser roles. 0085 and 0142 revoke this for earlier
--     trigger functions; these four were created after that and were never revoked.
REVOKE EXECUTE ON FUNCTION public.guard_bank_detail_change() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_payment_batch() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_payroll_one_time_line() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_overtime_request() FROM PUBLIC, anon, authenticated;

-- (c) Invoker-independent search_path for a function created without one (0012, redefined in 0142).
ALTER FUNCTION public.prevent_published_payslip_mutation() SET search_path = public;
