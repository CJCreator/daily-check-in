-- 0163: audit rows are read only by the server.
--
-- What: signed-in users lose SELECT on audit_logs and its read policy is dropped. The Audit log
-- page, access history and imports already read it through server functions with the service role.
--
-- Why: one server path reads the audit log, so its masking always applies.
--
-- Undo: GRANT SELECT ON public.audit_logs TO authenticated; and re-create the policy
-- "audit_logs readable by hr_admin" from 0074.

REVOKE ALL ON public.audit_logs FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "audit_logs readable by hr_admin" ON public.audit_logs;
GRANT ALL ON public.audit_logs TO service_role;
