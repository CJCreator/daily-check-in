-- 0062_restrict_current_employee_team_id.sql
--
-- 0061 added current_employee_team_id(), a SECURITY DEFINER helper used by the
-- role- and team-scoped SELECT policies on leave_rules and approval_chains.
-- Postgres grants EXECUTE on new functions to PUBLIC, and anon inherits it, so
-- the helper was callable through /rest/v1/rpc without signing in; the real-db
-- function-exposure test caught it. It returns NULL for an anonymous caller, so
-- nothing leaked, but an anonymous visitor has no business calling it.
--
-- 0056 revoked every function that existed then and altered default privileges;
-- this function is newer, so revoke it explicitly. The policies that call it run
-- as authenticated, which keeps the grant they need.

REVOKE EXECUTE ON FUNCTION public.current_employee_team_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_employee_team_id() TO authenticated, service_role;
