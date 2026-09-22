-- F18 (remaining piece, decision D4): migration 0029 gave `authenticated`
-- a column-level UPDATE grant on `employees` that still included several
-- HR/Admin-only fields (statutory flags, exit lifecycle, `active`/`status`,
-- `email`). `saveEmployee` (the HR-only server function, which writes
-- through the service-role client) is today the only *application* path
-- that touches them, but nothing at the database level stopped a direct
-- PostgREST UPDATE from a manager's own token the way migrations
-- 0036/0037's triggers stop the attendance/team-lead cases. Close that at
-- the grant level: a table-level GRANT cannot be narrowed by a later
-- column-level REVOKE, so the UPDATE grant is withdrawn and re-issued for
-- only the columns a non-HR authenticated user may still legitimately
-- write directly (their own scoped fields, per D4's "managers keep only
-- fields they legitimately own").
--
-- Columns removed from the authenticated UPDATE grant:
--   is_pf_eligible, pf_capped, is_esi_eligible, exit_date,
--   last_working_day, offboarding_status, active, status, email

REVOKE UPDATE ON public.employees FROM authenticated;

GRANT UPDATE (
  name, team_id, join_date, first_login_at, phone_number, employee_code,
  reporting_manager_id, skip_level_manager_id, hr_contact_id,
  resignation_date, notice_period_days, exit_reason, shift_start_time,
  shift_end_time
) ON public.employees TO authenticated;

GRANT ALL ON public.employees TO service_role;
