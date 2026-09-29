-- 0053_least_privilege_table_grants.sql
--
-- Audit finding N3. Supabase grants every new table in `public` to anon and authenticated by
-- default privileges. Row-level security decides which rows those roles can read or change, but
-- it is the only thing standing between them and the audit trail: INSERT/UPDATE/DELETE on
-- audit_logs are refused only because no policy allows them, and TRUNCATE is not subject to RLS
-- at all. The audit trail should not rely on a policy staying absent.
--
-- 1. audit_logs: read-only for signed-in users (HR sees rows through the existing policy),
--    written only by the service role. Anonymous users get nothing.
REVOKE ALL ON public.audit_logs FROM anon, authenticated;
GRANT SELECT ON public.audit_logs TO authenticated;
GRANT ALL ON public.audit_logs TO service_role;

-- 2. Every public table: the app never truncates, creates triggers on, or references tables as
--    a browser-side role, so those privileges are removed from anon and authenticated. Ordinary
--    SELECT/INSERT/UPDATE/DELETE grants are left exactly as they are; RLS governs those.
REVOKE TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM anon, authenticated;

-- 3. Tables created later by this role do not get them back.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLES FROM anon, authenticated;
