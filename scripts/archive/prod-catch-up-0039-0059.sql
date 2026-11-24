-- prod-catch-up-0039-0059.sql
--
-- Brings a production database that stops at migration 0038 (plus 0052) up to 0059, in one
-- all-or-nothing transaction. Generated from drizzle/migrations (0039-0051 and 0053-0059; 0052 is
-- already applied). Do not edit by hand: if a migration changes, regenerate this file.
--
-- WHY IT EXISTS
--   The 2026-09-29 run of scripts/verify-production.sql found 0039-0051 and 0053-0059 missing
--   (docs/AUDIT-LEDGER.md, section G). Drizzle's migrator would skip 0039-0051, because 0052's
--   journal timestamp is later than theirs, so they are applied here by hand, in order.
--
-- BEFORE YOU RUN IT
--   1. Take a backup (Supabase dashboard > Database > Backups), and note the time.
--   2. Run it in a quiet period. The tables it alters are locked until it commits (seconds).
--
-- HOW TO RUN
--   Paste the whole file into the SQL editor and run it once. The editor may ask you to confirm
--   "destructive operations": that is the DROP POLICY / DROP TRIGGER ... IF EXISTS lines, which
--   replace objects with their new definitions. Confirm.
--
-- WHAT YOU SHOULD SEE
--   Success: a single row reading "Caught up through 0059 ...". Then run
--   scripts/verify-production.sql and send back the table.
--   Failure: an error naming the reason. NOTHING is changed: the whole script is one transaction,
--   and the checks at the start and end abort it if production is not in the expected state or does
--   not finish in the expected state. If the editor then says a transaction is still open, run
--   ROLLBACK; once. Send back the exact error text.
--
-- WHAT IT DOES
--   Preflight   refuses to run unless production is where the 2026-09-29 check said it is, and
--               unless the existing data will not trip 0039 (leave balances) or 0044 (clock times).
--   Migrations  0039-0051, then 0053-0059, exactly as in the repository.
--   Postflight  re-runs the relevant checks of verify-production.sql inside the transaction and
--               aborts (rolling everything back) if any of them fails.
--   Tracker     records the applied migrations in drizzle.__drizzle_migrations if that table exists,
--               so a later drizzle run does not try to apply 0053-0059 a second time.
--   Because it is one transaction, nobody can see the intermediate state: the window in which 0039's
--   functions are callable by anonymous users (closed by 0056) never exists outside it.

BEGIN;

-- =====================================================================================
-- PREFLIGHT
-- =====================================================================================
DO $preflight$
DECLARE
  n bigint;
BEGIN
  -- Where production should be.
  IF to_regclass('public.app_config') IS NOT NULL OR to_regclass('public.leave_accrual_log') IS NOT NULL THEN
    RAISE EXCEPTION 'Preflight: 0039 looks already applied (public.app_config or public.leave_accrual_log exists). Do not run this script; send this message back.';
  END IF;
  IF to_regclass('public.payout_batches') IS NOT NULL OR to_regclass('public.employee_salary_history') IS NOT NULL THEN
    RAISE EXCEPTION 'Preflight: part of 0040-0051 looks already applied (payout_batches or employee_salary_history exists). Do not run this script; send this message back.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_payroll_runs_scope_overlap') THEN
    RAISE EXCEPTION 'Preflight: 0052 (payroll overlap guard) is not applied, which the 2026-09-29 check found it was. Send this message back.';
  END IF;
  IF to_regprocedure('public.enforce_attendance_self_punch()') IS NULL
     OR to_regprocedure('public.enforce_team_lead_hr_only()') IS NULL THEN
    RAISE EXCEPTION 'Preflight: 0036 or 0037 is missing (enforce_attendance_self_punch / enforce_team_lead_hr_only). Send this message back.';
  END IF;

  -- Data that would make 0039 fail: unlabelled balances and no CL code to label them with.
  SELECT count(*) INTO n FROM public.leave_balances WHERE code_id IS NULL;
  IF n > 0 AND NOT EXISTS (SELECT 1 FROM public.attendance_codes WHERE short_code = 'CL') THEN
    RAISE EXCEPTION 'Preflight: % leave_balances rows have no code_id and there is no CL attendance code to label them with; 0039 would fail on NOT NULL. Send this message back.', n;
  END IF;

  -- Data that would make 0044 fail: clock times that run backwards.
  SELECT count(*) INTO n FROM public.work_sessions WHERE check_out_at IS NOT NULL AND check_out_at < check_in_at;
  IF n > 0 THEN
    RAISE EXCEPTION 'Preflight: % work_sessions rows have check_out_at before check_in_at; 0044 would fail. Correct or send back the row ids first.', n;
  END IF;
  SELECT count(*) INTO n FROM public.work_breaks WHERE ended_at IS NOT NULL AND ended_at < started_at;
  IF n > 0 THEN
    RAISE EXCEPTION 'Preflight: % work_breaks rows have ended_at before started_at; 0044 would fail. Correct or send back the row ids first.', n;
  END IF;

  RAISE NOTICE 'Preflight passed.';
END
$preflight$;

-- =====================================================================================
-- 0039_leave_balance_composite_key_and_accrual_idempotency
-- =====================================================================================
-- 0039_leave_balance_composite_key_and_accrual_idempotency.sql
-- WP4: F15 (decision D7) leave_balances unique key becomes
-- (employee_id, code_id, year); F16 idempotent monthly accrual + scheduled
-- cron jobs for leave accrual, leave rollover and the work-sessions sweep.

-- -----------------------------------------------------------------------------
-- F15: leave_balances composite key (employee_id, code_id, year)
-- -----------------------------------------------------------------------------
-- ADR-0019 documents a per-code balance (composite key). Migration 0018 added
-- the `code_id` column and backfilled every existing row to CL, but kept the
-- original UNIQUE (employee_id, year) constraint, so a second leave type
-- (e.g. Comp-Off) could never get its own balance row — the application had
-- to fall back to "the general row", pooling every leave type into one
-- balance. Fix the key; per decision D7, never reset a balance: keep every
-- existing row as the balance of the code it's already tagged with, and only
-- add empty rows for the other configured leave codes.

-- 1. Backfill: any row still missing code_id (e.g. inserted by the
--    salary_rules-fallback accrual branch before this migration) is tagged
--    to CL, exactly like 0018's own backfill did — this labels a row, it
--    never changes carried_forward_days/accrued_days/used_days.
UPDATE public.leave_balances
SET code_id = (SELECT id FROM public.attendance_codes WHERE short_code = 'CL' LIMIT 1)
WHERE code_id IS NULL
  AND EXISTS (SELECT 1 FROM public.attendance_codes WHERE short_code = 'CL');

-- 2. Drop the old (employee_id, year) uniqueness — a code_id-scoped row for
--    a second leave type must be able to coexist with the CL row for the
--    same employee/year.
ALTER TABLE public.leave_balances
  DROP CONSTRAINT IF EXISTS leave_balances_employee_id_year_key;

-- 3. code_id is no longer optional: every row from here on is the balance
--    of one specific code. (Any row that still has no code_id at this point
--    has no CL code to backfill to either — an empty seed/demo database —
--    so there is nothing to violate NOT NULL against.)
ALTER TABLE public.leave_balances
  ALTER COLUMN code_id SET NOT NULL;

-- 4. The real unique key.
CREATE UNIQUE INDEX IF NOT EXISTS leave_balances_employee_code_year_idx
  ON public.leave_balances (employee_id, code_id, year);

-- 5. D7: create empty rows (0/0/0) for every other configured leave code
--    (any code with a leave_rules entry) alongside each employee's existing
--    balance year, so the pooled fallback can never be reached again. Never
--    touches an existing row (ON CONFLICT DO NOTHING against the new key).
INSERT INTO public.leave_balances (employee_id, code_id, year, carried_forward_days, accrued_days, used_days)
SELECT DISTINCT lb.employee_id, lr.code_id, lb.year, 0, 0, 0
FROM public.leave_balances lb
CROSS JOIN (SELECT DISTINCT code_id FROM public.leave_rules) lr
ON CONFLICT (employee_id, code_id, year) DO NOTHING;

COMMENT ON INDEX public.leave_balances_employee_code_year_idx IS
  'F15/D7: one balance row per employee per leave code per year.';

-- -----------------------------------------------------------------------------
-- F16: idempotent monthly accrual (per employee/code/year/month marker)
-- -----------------------------------------------------------------------------
-- accrueMonthlyLeaveBalances previously added `monthly_allowance` to
-- `accrued_days` on every call with no record of which month was already
-- credited — a retry, or a second manual run in the same month, silently
-- double-credited every employee. Track each month's credit explicitly;
-- the application checks this table before crediting and skips a month
-- already recorded here.
CREATE TABLE IF NOT EXISTS public.leave_accrual_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  code_id uuid NOT NULL REFERENCES public.attendance_codes(id) ON DELETE CASCADE,
  year integer NOT NULL,
  month integer NOT NULL CHECK (month BETWEEN 1 AND 12),
  amount numeric NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, code_id, year, month)
);

GRANT SELECT ON public.leave_accrual_log TO authenticated;
GRANT ALL ON public.leave_accrual_log TO service_role;
ALTER TABLE public.leave_accrual_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "leave accrual log viewable by hr" ON public.leave_accrual_log;
CREATE POLICY "leave accrual log viewable by hr" ON public.leave_accrual_log
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'hr_admin'));

-- -----------------------------------------------------------------------------
-- F16: scheduled jobs (cron.schedule -> pg_net HTTP call with the cron token)
-- -----------------------------------------------------------------------------
-- Mirrors 0017's purge-stale-bulk-uploads registration pattern: skip
-- gracefully (RAISE NOTICE, no error) if pg_cron/pg_net aren't available or
-- the app's base URL hasn't been configured yet, so this migration still
-- applies cleanly to a database that isn't wired up to the deployed app.
CREATE TABLE IF NOT EXISTS public.app_config (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.app_config TO authenticated;
GRANT ALL ON public.app_config TO service_role;
ALTER TABLE public.app_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "app config readable by hr" ON public.app_config;
CREATE POLICY "app config readable by hr" ON public.app_config
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'hr_admin'));
-- Ops sets this once: `insert into public.app_config (key, value) values
-- ('app_base_url', 'https://<deployed-host>') on conflict (key) do update
-- set value = excluded.value;` The scheduled jobs below are inert (RAISE
-- NOTICE and skip) until it's set.

CREATE OR REPLACE FUNCTION public.trigger_scheduled_route(_job_name text, _path text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_base_url text;
  v_token text;
BEGIN
  SELECT value INTO v_base_url FROM public.app_config WHERE key = 'app_base_url';
  IF v_base_url IS NULL THEN
    RAISE NOTICE 'trigger_scheduled_route(%): app_base_url not configured, skipping', _job_name;
    RETURN;
  END IF;

  SELECT token INTO v_token FROM public.cron_secrets WHERE name = _job_name;
  IF v_token IS NULL THEN
    RAISE NOTICE 'trigger_scheduled_route(%): no cron_secrets token, skipping', _job_name;
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := v_base_url || _path,
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_token, 'Content-Type', 'application/json'),
    body := '{}'::jsonb
  );
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'trigger_scheduled_route(%) failed: %', _job_name, SQLERRM;
END;
$$;

GRANT EXECUTE ON FUNCTION public.trigger_scheduled_route(text, text) TO service_role;

-- Seed a cron_secrets token for each job so trigger_scheduled_route has one
-- to present (F17/existing routes already read this table the same way).
INSERT INTO public.cron_secrets (name) VALUES ('leave_accrual') ON CONFLICT (name) DO NOTHING;
INSERT INTO public.cron_secrets (name) VALUES ('leave_rollover') ON CONFLICT (name) DO NOTHING;
INSERT INTO public.cron_secrets (name) VALUES ('work_sessions') ON CONFLICT (name) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    -- Monthly leave accrual: 00:10 IST on the 1st = 18:40 UTC previous day.
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'leave-accrual-monthly') THEN
      PERFORM cron.unschedule('leave-accrual-monthly');
    END IF;
    PERFORM cron.schedule(
      'leave-accrual-monthly',
      '40 18 28-31 * *',
      $job$SELECT public.trigger_scheduled_route('leave_accrual', '/api/public/cron/leave-accrual') WHERE extract(day from (now() + interval '1 day') at time zone 'Asia/Kolkata') = 1$job$
    );

    -- Annual rollover: just after midnight IST on Jan 1 = 18:35 UTC Dec 31.
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'leave-rollover-annual') THEN
      PERFORM cron.unschedule('leave-rollover-annual');
    END IF;
    PERFORM cron.schedule(
      'leave-rollover-annual',
      '35 18 31 12 *',
      $job$SELECT public.trigger_scheduled_route('leave_rollover', '/api/public/cron/leave-rollover')$job$
    );

    -- Hourly work-session sweep (login/logout reminders, auto-logout).
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'work-sessions-hourly') THEN
      PERFORM cron.unschedule('work-sessions-hourly');
    END IF;
    PERFORM cron.schedule(
      'work-sessions-hourly',
      '5 * * * *',
      $job$SELECT public.trigger_scheduled_route('work_sessions', '/api/public/cron/work-sessions')$job$
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron registration skipped: %', SQLERRM;
END $$;

-- =====================================================================================
-- 0040_comp_off_credit_dedup_and_target_code
-- =====================================================================================
-- 0040_comp_off_credit_dedup_and_target_code.sql
-- F29: comp-off crediting was check-then-act against an audit_logs marker
-- (two concurrent punches could both pass the check and both credit; the
-- marker write itself could silently fail per F5's bug class) and picked
-- "whichever of CCL/CO happens to come back first" as the credit target.

-- A real unique constraint, not a race-prone check-then-act read: the
-- second concurrent credit attempt for the same (employee, date) now fails
-- at the database with 23505 instead of both succeeding.
CREATE TABLE IF NOT EXISTS public.comp_off_credits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  date date NOT NULL,
  code_id uuid NOT NULL REFERENCES public.attendance_codes(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, date)
);

GRANT SELECT ON public.comp_off_credits TO authenticated;
GRANT ALL ON public.comp_off_credits TO service_role;
ALTER TABLE public.comp_off_credits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "comp off credits readable by self or hr" ON public.comp_off_credits;
CREATE POLICY "comp off credits readable by self or hr" ON public.comp_off_credits
  FOR SELECT TO authenticated USING (public.can_view_employee(employee_id));

-- Which attendance code a comp-off credit is posted to is now an explicit,
-- HR-configured flag on attendance_codes, not "the first of CCL/CO the
-- query happens to return". Backfilled to the existing CCL code (the code
-- ADR-0019/attendance.ts already treat as the comp-off leave type) so
-- behaviour is unchanged until HR picks a different code.
ALTER TABLE public.attendance_codes
  ADD COLUMN IF NOT EXISTS is_comp_off_credit_target boolean NOT NULL DEFAULT false;

UPDATE public.attendance_codes
SET is_comp_off_credit_target = true
WHERE short_code = 'CCL'
  AND NOT EXISTS (
    SELECT 1 FROM public.attendance_codes WHERE is_comp_off_credit_target = true
  );

-- At most one target code at a time (crediting logic picks a single row).
CREATE UNIQUE INDEX IF NOT EXISTS attendance_codes_single_comp_off_target_idx
  ON public.attendance_codes ((is_comp_off_credit_target))
  WHERE is_comp_off_credit_target = true;

-- =====================================================================================
-- 0041_optional_holiday_quota
-- =====================================================================================
-- 0041_optional_holiday_quota.sql
-- F40 (decision D5): "Optional holidays: approval and quota? Approval
-- through the normal chain; quota is configurable in Leave Rules, default
-- 2 per year; only real claims count toward it." The quota was previously
-- hard-coded to 2 in application code with no way for HR to change it.
-- (It lives on company_profile rather than leave_rules because leave_rules
-- rows are always scoped to a specific attendance code, and an optional
-- holiday claim isn't itself a distinct leave code with its own ledger —
-- it's a claim against whichever approval-required code HR has configured
-- to receive it. HR still configures it from the Settings/Leave Rules
-- surface; the quota just isn't stored in the leave_rules table.)
ALTER TABLE public.company_profile
  ADD COLUMN IF NOT EXISTS optional_holiday_quota integer NOT NULL DEFAULT 2;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'optional_holiday_quota_non_negative'
  ) THEN
    ALTER TABLE public.company_profile
      ADD CONSTRAINT optional_holiday_quota_non_negative CHECK (optional_holiday_quota >= 0);
  END IF;
END $$;

-- =====================================================================================
-- 0042_wp5_offboarding_lifecycle_and_work_session_lockout
-- =====================================================================================
-- WP5: F57/F94 (offboarding does not remove operational access), F95 (alumni
-- can still write work_sessions/work_breaks), F21 (alumni payslip access
-- outlives the 90-day window, decision D9).

-- 1. F57/F94: has_role() ignored employees.active/offboarding_status, so an
-- archived alumnus who still had an hr_admin/manager row in user_roles kept
-- every server-side and RLS check that gates on that role. A user with no
-- matching employees row (e.g. mid-onboarding) is left unaffected — only a
-- *known* inactive/archived employee loses the role.
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.employees e
    WHERE e.user_id = _user_id
      AND (e.active = false OR e.offboarding_status = 'settled_and_archived')
  );
$$;

-- 2. F95: no policy on work_sessions/work_breaks checked whether the
-- employee is still active, not archived, and on-or-before their last
-- working day. can_edit_work_session mirrors the same gate punchAttendance
-- already applies to attendance_entries (migration 0030/0036).
CREATE OR REPLACE FUNCTION public.can_edit_work_session(_employee_id uuid, _date date)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.employees e
    WHERE e.id = _employee_id
      AND e.active = true
      AND e.offboarding_status IS DISTINCT FROM 'settled_and_archived'
      AND (e.last_working_day IS NULL OR _date <= e.last_working_day)
      AND (e.exit_date IS NULL OR _date <= e.exit_date)
  );
$$;

CREATE OR REPLACE FUNCTION public.can_edit_work_break(_session_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.can_edit_work_session(ws.employee_id, ws.date)
  FROM public.work_sessions ws
  WHERE ws.id = _session_id;
$$;

DROP POLICY IF EXISTS "Check in for self or managed employee" ON public.work_sessions;
CREATE POLICY "Check in for self or managed employee"
  ON public.work_sessions FOR INSERT TO authenticated
  WITH CHECK (
    (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id))
    AND public.can_edit_work_session(employee_id, date)
  );

DROP POLICY IF EXISTS "Update own or managed work session" ON public.work_sessions;
CREATE POLICY "Update own or managed work session"
  ON public.work_sessions FOR UPDATE TO authenticated
  USING (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id))
  WITH CHECK (
    (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id))
    AND public.can_edit_work_session(employee_id, date)
  );

DROP POLICY IF EXISTS "Log breaks for self or managed employee" ON public.work_breaks;
CREATE POLICY "Log breaks for self or managed employee"
  ON public.work_breaks FOR INSERT TO authenticated
  WITH CHECK (
    (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id))
    AND public.can_edit_work_break(session_id)
  );

DROP POLICY IF EXISTS "Update own or managed breaks" ON public.work_breaks;
CREATE POLICY "Update own or managed breaks"
  ON public.work_breaks FOR UPDATE TO authenticated
  USING (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id))
  WITH CHECK (
    (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id))
    AND public.can_edit_work_break(session_id)
  );

-- 3. F21/D9: the 90-day alumni window was enforced only in the
-- getMyFnfSettlement server function. Apply it directly in the payslips
-- RLS policy and the payslip storage helper so it holds regardless of
-- caller. A non-alumni's access is untouched (the CASE short-circuits true).
CREATE OR REPLACE FUNCTION public.alumni_access_active(_employee_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN e.offboarding_status IS DISTINCT FROM 'settled_and_archived' THEN true
    WHEN COALESCE(e.last_working_day, e.exit_date) IS NULL THEN false
    ELSE now() <= (
      COALESCE(e.last_working_day, e.exit_date)::timestamptz
      + (COALESCE(fs.alumni_portal_days, 90) || ' days')::interval
    )
  END
  FROM public.employees e
  LEFT JOIN public.fnf_settings fs ON fs.id = 1
  WHERE e.id = _employee_id;
$$;

DROP POLICY IF EXISTS "payslips readable by hr or owner when published" ON public.payslips;
CREATE POLICY "payslips readable by hr or owner when published" ON public.payslips
  FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr_admin')
    OR (
      employee_id = public.current_employee_id()
      AND public.run_is_published(payroll_run_id)
      AND public.alumni_access_active(employee_id)
    )
  );

CREATE OR REPLACE FUNCTION public.can_access_payslip_file(_user_id uuid, _object_name text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
BEGIN
  IF _user_id IS NULL OR _object_name IS NULL THEN
    RETURN false;
  END IF;

  -- HR Admins can read any payslip PDF in the bucket
  IF public.has_role(_user_id, 'hr_admin') THEN
    RETURN true;
  END IF;

  -- Employees can read only their own published payslips, and only while
  -- their alumni access window (D9) is still active.
  RETURN EXISTS (
    SELECT 1
    FROM public.payslips p
    JOIN public.payroll_runs r ON r.id = p.payroll_run_id
    JOIN public.employees e ON e.id = p.employee_id
    WHERE e.user_id = _user_id
      AND r.status = 'published'
      AND _object_name = p.employee_id::text || '/' || p.payroll_run_id::text || '.pdf'
      AND public.alumni_access_active(e.id)
  );
END;
$$;

-- =====================================================================================
-- 0043_teams_department
-- =====================================================================================
-- F48: add department column to teams (nullable text, editable by HR)
ALTER TABLE "teams" ADD COLUMN IF NOT EXISTS "department" text;

-- =====================================================================================
-- 0044_work_sessions_hardening
-- =====================================================================================
-- Migration 0044: F47 work sessions & breaks hardening
-- 1. Ensure check_out_at >= check_in_at
ALTER TABLE public.work_sessions
  DROP CONSTRAINT IF EXISTS work_sessions_check_out_after_check_in;

ALTER TABLE public.work_sessions
  ADD CONSTRAINT work_sessions_check_out_after_check_in
  CHECK (check_out_at IS NULL OR check_out_at >= check_in_at);

-- 2. Ensure break ended_at >= started_at
ALTER TABLE public.work_breaks
  DROP CONSTRAINT IF EXISTS work_breaks_ended_after_started;

ALTER TABLE public.work_breaks
  ADD CONSTRAINT work_breaks_ended_after_started
  CHECK (ended_at IS NULL OR ended_at >= started_at);

-- 3. Reject direct API writes by non-privileged users with forged check_in_at far from now
CREATE OR REPLACE FUNCTION public.enforce_work_session_clock()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_privileged boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT public.has_role(auth.uid(), 'hr_admin')
      OR public.can_manage_team(e.team_id)
    INTO v_privileged
  FROM public.employees e WHERE e.id = NEW.employee_id;

  IF COALESCE(v_privileged, false) THEN
    RETURN NEW;
  END IF;

  -- Disallow forged check_in_at (> 15 minutes away from current timestamp)
  IF abs(extract(epoch from (NEW.check_in_at - now()))) > 900 THEN
    RAISE EXCEPTION 'check_in_at cannot be set to a forged timestamp far from current time.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS work_sessions_enforce_clock ON public.work_sessions;
CREATE TRIGGER work_sessions_enforce_clock
  BEFORE INSERT OR UPDATE ON public.work_sessions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_work_session_clock();

-- =====================================================================================
-- 0045_company_logo_branding_storage
-- =====================================================================================
-- 0045_company_logo_branding_storage.sql
-- F104 (decision D13): Public branding storage bucket for company logo and logo_pdf_url column

-- 1. Create public branding bucket if not exists
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'branding',
  'branding',
  true,
  1048576, -- 1 MB
  ARRAY['image/png', 'image/jpeg']::text[]
)
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = 1048576,
  allowed_mime_types = ARRAY['image/png', 'image/jpeg']::text[];

-- 2. Storage policies for branding bucket
DROP POLICY IF EXISTS "branding images are publicly readable" ON storage.objects;
DROP POLICY IF EXISTS "branding images writable by hr admin" ON storage.objects;
DROP POLICY IF EXISTS "branding images updatable by hr admin" ON storage.objects;
DROP POLICY IF EXISTS "branding images deletable by hr admin" ON storage.objects;

CREATE POLICY "branding images are publicly readable"
ON storage.objects FOR SELECT
TO public
USING (bucket_id = 'branding');

CREATE POLICY "branding images writable by hr admin"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (bucket_id = 'branding' AND public.has_role(auth.uid(), 'hr_admin'));

CREATE POLICY "branding images updatable by hr admin"
ON storage.objects FOR UPDATE
TO authenticated
USING (bucket_id = 'branding' AND public.has_role(auth.uid(), 'hr_admin'))
WITH CHECK (bucket_id = 'branding' AND public.has_role(auth.uid(), 'hr_admin'));

CREATE POLICY "branding images deletable by hr admin"
ON storage.objects FOR DELETE
TO authenticated
USING (bucket_id = 'branding' AND public.has_role(auth.uid(), 'hr_admin'));

-- 3. Add logo_pdf_url to company_profile table
ALTER TABLE public.company_profile
ADD COLUMN IF NOT EXISTS logo_pdf_url text;

-- =====================================================================================
-- 0046_payroll_customization
-- =====================================================================================
-- -----------------------------------------------------------------------------
-- 0046. Payroll Customization Parameters (cutoff, divisor, HRA, PT slabs)
-- -----------------------------------------------------------------------------

ALTER TABLE public.salary_rules
  ADD COLUMN IF NOT EXISTS payroll_cutoff_day INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pay_divisor_strategy TEXT DEFAULT 'fixed_standard_days',
  ADD COLUMN IF NOT EXISTS hra_percentage NUMERIC DEFAULT 40,
  ADD COLUMN IF NOT EXISTS pt_slabs JSONB DEFAULT NULL;

UPDATE public.salary_rules
SET
  payroll_cutoff_day = COALESCE(payroll_cutoff_day, 0),
  pay_divisor_strategy = COALESCE(pay_divisor_strategy, 'fixed_standard_days'),
  hra_percentage = COALESCE(hra_percentage, 40)
WHERE team_id IS NULL;

-- =====================================================================================
-- 0047_payslip_breakdown_and_bank_details
-- =====================================================================================
-- -----------------------------------------------------------------------------
-- 0047. Payslip Earnings Breakdown & Employee Bank Details
-- -----------------------------------------------------------------------------

-- 1. Persist granular earnings components on payslips
ALTER TABLE public.payslips
  ADD COLUMN IF NOT EXISTS hra NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS special_allowance NUMERIC DEFAULT 0;

-- 2. Add banking details on employees for direct salary credit disbursement
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS bank_name TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS bank_account_number TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS bank_ifsc TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS bank_account_holder_name TEXT DEFAULT NULL;

-- =====================================================================================
-- 0048_employee_master_data_expansion
-- =====================================================================================
-- -----------------------------------------------------------------------------
-- 0048. Employee Master Data Expansion (Demographics, Classification, Tax Regime)
-- -----------------------------------------------------------------------------

-- 1. Demographics & Address
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS dob DATE DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS gender TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS emergency_contact_name TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS emergency_contact_phone TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS current_address TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS permanent_address TEXT DEFAULT NULL;

-- 2. Employment Classification & Pay Frequency
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS classification TEXT NOT NULL DEFAULT 'full_time',
  ADD COLUMN IF NOT EXISTS pay_frequency TEXT NOT NULL DEFAULT 'monthly';

-- 3. Tax Regime Election & Window
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS tax_regime TEXT NOT NULL DEFAULT 'new',
  ADD COLUMN IF NOT EXISTS tax_regime_declared_at TIMESTAMPTZ DEFAULT now();

-- 4. Soft Deletion & Archival State
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT false;

-- 5. Add validation constraints safely via DO block
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_employee_classification'
  ) THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT chk_employee_classification
      CHECK (classification IN ('full_time', 'part_time', 'contractor', 'intern', 'hourly'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_employee_tax_regime'
  ) THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT chk_employee_tax_regime
      CHECK (tax_regime IN ('new', 'old'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_employee_pan_format'
  ) THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT chk_employee_pan_format
      CHECK (pan IS NULL OR pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]{1}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_employee_ifsc_format'
  ) THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT chk_employee_ifsc_format
      CHECK (bank_ifsc IS NULL OR bank_ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_employee_uan_format'
  ) THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT chk_employee_uan_format
      CHECK (uan IS NULL OR uan ~ '^[0-9]{12}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_employee_esi_format'
  ) THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT chk_employee_esi_format
      CHECK (esi_number IS NULL OR esi_number ~ '^[0-9]{17}$');
  END IF;
END $$;

-- 5b. Unique Tax ID Indexes (per active/unarchived employee)
CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_pan_unique
  ON public.employees (pan)
  WHERE pan IS NOT NULL AND is_archived = false;

CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_uan_unique
  ON public.employees (uan)
  WHERE uan IS NOT NULL AND is_archived = false;

CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_esi_unique
  ON public.employees (esi_number)
  WHERE esi_number IS NOT NULL AND is_archived = false;

-- 6. Historical Salary Tracking Table
CREATE TABLE IF NOT EXISTS public.employee_salary_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  effective_from DATE NOT NULL,
  effective_to DATE DEFAULT NULL,
  base_salary NUMERIC NOT NULL CHECK (base_salary >= 0),
  reason TEXT NOT NULL DEFAULT 'Annual Revision',
  revised_by UUID REFERENCES public.employees(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employee_salary_history_employee_dates
  ON public.employee_salary_history (employee_id, effective_from);

-- Enable RLS on salary history
ALTER TABLE public.employee_salary_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "salary history hr admin only" ON public.employee_salary_history;
CREATE POLICY "salary history hr admin only" ON public.employee_salary_history
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'hr_admin'))
  WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));

GRANT ALL ON public.employee_salary_history TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.employee_salary_history TO authenticated;

-- =====================================================================================
-- 0049_granular_timekeeping_and_attendance
-- =====================================================================================
-- -----------------------------------------------------------------------------
-- 0049. Granular Timekeeping, Multi-Punch, Shift Rostering & Corrections
-- -----------------------------------------------------------------------------

-- 1. Multi-Punch & Missing Punch Flags on work_sessions
ALTER TABLE public.work_sessions
  ADD COLUMN IF NOT EXISTS punch_sequence INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS is_missing_punch BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS exception_resolved BOOLEAN NOT NULL DEFAULT false;

-- Update unique constraint to allow multiple punches per day (Option A)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'work_sessions_employee_date_unique'
  ) THEN
    ALTER TABLE public.work_sessions DROP CONSTRAINT work_sessions_employee_date_unique;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'work_sessions_employee_date_punch_unique'
  ) THEN
    ALTER TABLE public.work_sessions
      ADD CONSTRAINT work_sessions_employee_date_punch_unique
      UNIQUE (employee_id, date, punch_sequence);
  END IF;
END $$;

-- 2. Work Session Corrections Table (Immutable Audit Trail)
CREATE TABLE IF NOT EXISTS public.work_session_corrections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.work_sessions(id) ON DELETE CASCADE,
  requested_check_in TIMESTAMPTZ DEFAULT NULL,
  requested_check_out TIMESTAMPTZ DEFAULT NULL,
  requested_break_minutes INTEGER DEFAULT 0,
  reason TEXT NOT NULL,
  requested_by UUID NOT NULL REFERENCES public.employees(id),
  approver_id UUID REFERENCES public.employees(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS idx_work_session_corrections_session
  ON public.work_session_corrections (session_id);

CREATE INDEX IF NOT EXISTS idx_work_session_corrections_status
  ON public.work_session_corrections (status);

ALTER TABLE public.work_session_corrections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "work session corrections readable by involved" ON public.work_session_corrections;
CREATE POLICY "work session corrections readable by involved" ON public.work_session_corrections
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR requested_by = public.current_employee_id()
    OR approver_id = public.current_employee_id()
  );

GRANT ALL ON public.work_session_corrections TO service_role;
GRANT SELECT, INSERT ON public.work_session_corrections TO authenticated;

-- 3. Flexible Work Patterns Table
CREATE TABLE IF NOT EXISTS public.work_patterns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  pattern_type TEXT NOT NULL DEFAULT 'standard' CHECK (pattern_type IN ('standard', 'compressed_4x10', 'compressed_9_80', 'flex_core', 'custom')),
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to DATE DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_work_patterns_employee_dates
  ON public.work_patterns (employee_id, effective_from);

ALTER TABLE public.work_patterns ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "work patterns readable in scope" ON public.work_patterns;
CREATE POLICY "work patterns readable in scope" ON public.work_patterns
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR employee_id = public.current_employee_id()
  );

GRANT ALL ON public.work_patterns TO service_role;
GRANT SELECT ON public.work_patterns TO authenticated;

-- 4. Overtime, Night Premium & Rounding Parameters in salary_rules
ALTER TABLE public.salary_rules
  ADD COLUMN IF NOT EXISTS ot_daily_threshold_hours NUMERIC DEFAULT 9.0,
  ADD COLUMN IF NOT EXISTS ot_weekly_threshold_hours NUMERIC DEFAULT 48.0,
  ADD COLUMN IF NOT EXISTS ot_multiplier NUMERIC DEFAULT 2.0,
  ADD COLUMN IF NOT EXISTS night_shift_start TIME DEFAULT '22:00:00',
  ADD COLUMN IF NOT EXISTS night_shift_end TIME DEFAULT '06:00:00',
  ADD COLUMN IF NOT EXISTS night_premium_multiplier NUMERIC DEFAULT 1.25,
  ADD COLUMN IF NOT EXISTS rounding_rule TEXT DEFAULT 'quarter_nearest',
  ADD COLUMN IF NOT EXISTS rounding_threshold_minutes INTEGER DEFAULT 15;

-- 5. Attendance codes for Sick, Annual and Unpaid Leave, and Absent
--
-- Columns are the real ones on attendance_codes (short_code, payroll_treatment, archived); an
-- earlier draft of this statement used code / treatment / is_active, which do not exist, so the
-- migration could not be replayed. Treatments follow the convention already in use: paid leave
-- that draws a balance is 'leave_deduction' (as SL is configured today), and 'paid_leave' is not
-- a treatment payroll recognises. DO NOTHING rather than DO UPDATE so re-running this never
-- overwrites a label, weight or treatment HR has customised, nor un-archives a retired code.
INSERT INTO public.attendance_codes (short_code, label, day_weight, payroll_treatment, self_punchable, archived, color)
VALUES
  ('SL', 'Sick Leave', 1.0, 'leave_deduction', false, false, '#ef4444'),
  ('AL', 'Annual Leave', 1.0, 'leave_deduction', false, false, '#3b82f6'),
  ('UL', 'Unpaid Leave', 1.0, 'unpaid_loss_of_pay', false, false, '#6b7280'),
  ('ABS', 'Absent', 1.0, 'unpaid_loss_of_pay', false, false, '#dc2626')
ON CONFLICT (short_code) DO NOTHING;

-- =====================================================================================
-- 0050_income_tax_and_tds_engine
-- =====================================================================================
-- -----------------------------------------------------------------------------
-- 0050. Income Tax (Section 192), TDS Declarations & Form 16 Infrastructure
-- -----------------------------------------------------------------------------

-- 1. Company Profile: Add Employer TAN for Form 16 / TDS Compliance
ALTER TABLE public.company_profile
  ADD COLUMN IF NOT EXISTS tan TEXT DEFAULT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'company_profile_tan_format'
  ) THEN
    ALTER TABLE public.company_profile
      ADD CONSTRAINT company_profile_tan_format
      CHECK (tan IS NULL OR tan ~ '^[A-Z]{4}[0-9]{5}[A-Z]{1}$');
  END IF;
END $$;

-- 2. Employee Tax Declarations (Section 10, Chapter VI-A, Regime Choice)
CREATE TABLE IF NOT EXISTS public.employee_tax_declarations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  financial_year TEXT NOT NULL,
  regime TEXT NOT NULL DEFAULT 'new' CHECK (regime IN ('old', 'new')),
  section_80c NUMERIC NOT NULL DEFAULT 0 CHECK (section_80c >= 0 AND section_80c <= 150000),
  section_80d NUMERIC NOT NULL DEFAULT 0 CHECK (section_80d >= 0 AND section_80d <= 100000),
  section_80ccd_1b NUMERIC NOT NULL DEFAULT 0 CHECK (section_80ccd_1b >= 0 AND section_80ccd_1b <= 50000),
  section_80e NUMERIC NOT NULL DEFAULT 0 CHECK (section_80e >= 0),
  section_80g NUMERIC NOT NULL DEFAULT 0 CHECK (section_80g >= 0),
  section_80tta NUMERIC NOT NULL DEFAULT 0 CHECK (section_80tta >= 0 AND section_80tta <= 10000),
  section_24b NUMERIC NOT NULL DEFAULT 0 CHECK (section_24b >= 0 AND section_24b <= 200000),
  annual_rent_paid NUMERIC NOT NULL DEFAULT 0 CHECK (annual_rent_paid >= 0),
  landlord_pan TEXT DEFAULT NULL CHECK (landlord_pan IS NULL OR landlord_pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]{1}$'),
  metro_city BOOLEAN NOT NULL DEFAULT false,
  other_exemptions NUMERIC NOT NULL DEFAULT 0 CHECK (other_exemptions >= 0),
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('draft', 'submitted', 'verified', 'rejected')),
  verified_by UUID REFERENCES public.employees(id),
  verified_at TIMESTAMPTZ DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT employee_tax_declarations_emp_fy_unique UNIQUE (employee_id, financial_year)
);

CREATE INDEX IF NOT EXISTS idx_employee_tax_declarations_emp_fy
  ON public.employee_tax_declarations (employee_id, financial_year);

ALTER TABLE public.employee_tax_declarations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tax declarations readable by owner or admin" ON public.employee_tax_declarations;
CREATE POLICY "tax declarations readable by owner or admin" ON public.employee_tax_declarations
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR employee_id = public.current_employee_id()
  );

DROP POLICY IF EXISTS "tax declarations editable by owner or admin" ON public.employee_tax_declarations;
CREATE POLICY "tax declarations editable by owner or admin" ON public.employee_tax_declarations
  FOR ALL TO authenticated
  USING (
    public.is_admin()
    OR (employee_id = public.current_employee_id() AND status IN ('draft', 'submitted'))
  );

GRANT ALL ON public.employee_tax_declarations TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.employee_tax_declarations TO authenticated;

-- 3. Payroll YTD Accumulators (Cumulative Income & Tax Tracking)
CREATE TABLE IF NOT EXISTS public.payroll_ytd_accumulators (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  financial_year TEXT NOT NULL,
  months_processed INTEGER NOT NULL DEFAULT 0 CHECK (months_processed >= 0 AND months_processed <= 12),
  ytd_gross_pay NUMERIC NOT NULL DEFAULT 0,
  ytd_basic_wage NUMERIC NOT NULL DEFAULT 0,
  ytd_hra NUMERIC NOT NULL DEFAULT 0,
  ytd_special_allowance NUMERIC NOT NULL DEFAULT 0,
  ytd_pf NUMERIC NOT NULL DEFAULT 0,
  ytd_esi NUMERIC NOT NULL DEFAULT 0,
  ytd_pt NUMERIC NOT NULL DEFAULT 0,
  ytd_tds NUMERIC NOT NULL DEFAULT 0,
  last_payroll_run_id UUID REFERENCES public.payroll_runs(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT payroll_ytd_accumulators_emp_fy_unique UNIQUE (employee_id, financial_year)
);

CREATE INDEX IF NOT EXISTS idx_payroll_ytd_accumulators_emp_fy
  ON public.payroll_ytd_accumulators (employee_id, financial_year);

ALTER TABLE public.payroll_ytd_accumulators ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "ytd accumulators readable in scope" ON public.payroll_ytd_accumulators;
CREATE POLICY "ytd accumulators readable in scope" ON public.payroll_ytd_accumulators
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR employee_id = public.current_employee_id()
  );

GRANT ALL ON public.payroll_ytd_accumulators TO service_role;
GRANT SELECT ON public.payroll_ytd_accumulators TO authenticated;

-- =====================================================================================
-- 0051_pay_distribution_and_general_ledger
-- =====================================================================================
-- -----------------------------------------------------------------------------
-- 0051. Pay Distribution, Direct Deposit & General Ledger Double-Entry Engine
-- -----------------------------------------------------------------------------

-- 1. Payout Batches (NEFT / RTGS / NACH with Four-Eyes Dual Approval)
CREATE TABLE IF NOT EXISTS public.payout_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payroll_run_id UUID NOT NULL REFERENCES public.payroll_runs(id) ON DELETE CASCADE,
  batch_reference TEXT NOT NULL UNIQUE,
  payment_method TEXT NOT NULL DEFAULT 'neft' CHECK (payment_method IN ('neft', 'rtgs', 'nach', 'manual')),
  total_amount NUMERIC NOT NULL CHECK (total_amount >= 0),
  total_employees INTEGER NOT NULL CHECK (total_employees >= 0),
  checksum TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'approved', 'disbursed', 'rejected', 'cancelled')),
  initiated_by UUID NOT NULL REFERENCES public.employees(id),
  approved_by UUID REFERENCES public.employees(id),
  disbursed_at TIMESTAMPTZ DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_four_eyes_approval CHECK (approved_by IS NULL OR initiated_by <> approved_by)
);

CREATE INDEX IF NOT EXISTS idx_payout_batches_payroll_run
  ON public.payout_batches (payroll_run_id);

CREATE INDEX IF NOT EXISTS idx_payout_batches_status
  ON public.payout_batches (status);

ALTER TABLE public.payout_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "payout batches viewable by finance and admin" ON public.payout_batches;
CREATE POLICY "payout batches viewable by finance and admin" ON public.payout_batches
  FOR SELECT TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "payout batches manageable by finance and admin" ON public.payout_batches;
CREATE POLICY "payout batches manageable by finance and admin" ON public.payout_batches
  FOR ALL TO authenticated
  USING (public.is_admin());

GRANT ALL ON public.payout_batches TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.payout_batches TO authenticated;

-- 2. Payout Transactions (Per-Employee Bank Transfer Line Items)
CREATE TABLE IF NOT EXISTS public.payout_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payout_batch_id UUID NOT NULL REFERENCES public.payout_batches(id) ON DELETE CASCADE,
  payslip_id UUID NOT NULL REFERENCES public.payslips(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES public.employees(id),
  account_holder_name TEXT NOT NULL,
  account_number TEXT NOT NULL,
  ifsc_code TEXT NOT NULL CHECK (ifsc_code ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  bank_name TEXT NOT NULL,
  amount NUMERIC NOT NULL CHECK (amount > 0),
  narration TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processed', 'failed', 'held')),
  failure_reason TEXT DEFAULT NULL,
  utr_reference TEXT DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payout_transactions_batch
  ON public.payout_transactions (payout_batch_id);

CREATE INDEX IF NOT EXISTS idx_payout_transactions_employee
  ON public.payout_transactions (employee_id);

ALTER TABLE public.payout_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "payout transactions readable by admin or employee" ON public.payout_transactions;
CREATE POLICY "payout transactions readable by admin or employee" ON public.payout_transactions
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR employee_id = public.current_employee_id()
  );

GRANT ALL ON public.payout_transactions TO service_role;
GRANT SELECT ON public.payout_transactions TO authenticated;

-- 3. General Ledger Journal Entries (Double-Entry Balanced Invariant)
CREATE TABLE IF NOT EXISTS public.gl_journal_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payroll_run_id UUID REFERENCES public.payroll_runs(id) ON DELETE CASCADE,
  entry_number TEXT NOT NULL UNIQUE,
  entry_date DATE NOT NULL,
  description TEXT NOT NULL,
  total_debit NUMERIC NOT NULL CHECK (total_debit >= 0),
  total_credit NUMERIC NOT NULL CHECK (total_credit >= 0),
  is_posted BOOLEAN NOT NULL DEFAULT false,
  posted_at TIMESTAMPTZ DEFAULT NULL,
  posted_by UUID REFERENCES public.employees(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_double_entry_balance CHECK (total_debit = total_credit)
);

CREATE INDEX IF NOT EXISTS idx_gl_journal_entries_payroll_run
  ON public.gl_journal_entries (payroll_run_id);

ALTER TABLE public.gl_journal_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "gl journal entries readable by admin" ON public.gl_journal_entries;
CREATE POLICY "gl journal entries readable by admin" ON public.gl_journal_entries
  FOR SELECT TO authenticated
  USING (public.is_admin());

GRANT ALL ON public.gl_journal_entries TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.gl_journal_entries TO authenticated;

-- 4. General Ledger Journal Lines
CREATE TABLE IF NOT EXISTS public.gl_journal_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_entry_id UUID NOT NULL REFERENCES public.gl_journal_entries(id) ON DELETE CASCADE,
  account_code TEXT NOT NULL,
  account_name TEXT NOT NULL,
  line_type TEXT NOT NULL CHECK (line_type IN ('debit', 'credit')),
  amount NUMERIC NOT NULL CHECK (amount > 0),
  cost_center TEXT DEFAULT NULL,
  description TEXT DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gl_journal_lines_journal
  ON public.gl_journal_lines (journal_entry_id);

CREATE INDEX IF NOT EXISTS idx_gl_journal_lines_account
  ON public.gl_journal_lines (account_code);

ALTER TABLE public.gl_journal_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "gl journal lines readable by admin" ON public.gl_journal_lines;
CREATE POLICY "gl journal lines readable by admin" ON public.gl_journal_lines
  FOR SELECT TO authenticated
  USING (public.is_admin());

GRANT ALL ON public.gl_journal_lines TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.gl_journal_lines TO authenticated;

-- =====================================================================================
-- 0053_least_privilege_table_grants
-- =====================================================================================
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

-- =====================================================================================
-- 0054_is_admin_hr_only
-- =====================================================================================
-- 0054_is_admin_hr_only.sql
--
-- Audit finding N6. public.is_admin() was defined in 0000 as "HR admin OR manager". Migration 0016
-- stopped using it on the tables it audited, but 0050 (income tax engine) and 0051 (payouts and
-- general ledger) used it again. Through those policies any team manager could read every
-- employee's tax declaration and year-to-date tax, every payout batch and bank transaction and the
-- general ledger, and change tax declarations and payout batches. The app has no finance role and
-- nothing calls is_admin() from code; these tables are HR-only.
--
-- Redefining the function fixes every policy that uses it, and any that is added later.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_role(auth.uid(), 'hr_admin');
$$;

-- Two read policies leaned on the same function for legitimate manager visibility. Keep that, but
-- scoped to the manager's own people instead of the whole company.
DROP POLICY IF EXISTS "work patterns readable in scope" ON public.work_patterns;
CREATE POLICY "work patterns readable in scope" ON public.work_patterns
  FOR SELECT TO authenticated
  USING (public.is_admin() OR public.can_view_employee(employee_id));

DROP POLICY IF EXISTS "work session corrections readable by involved" ON public.work_session_corrections;
CREATE POLICY "work session corrections readable by involved" ON public.work_session_corrections
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR requested_by = public.current_employee_id()
    OR approver_id = public.current_employee_id()
    OR EXISTS (
      SELECT 1 FROM public.work_sessions s
      WHERE s.id = work_session_corrections.session_id
        AND public.can_view_employee(s.employee_id)
    )
  );

-- =====================================================================================
-- 0055_employees_write_least_privilege
-- =====================================================================================
-- 0055_employees_write_least_privilege.sql
--
-- Audit finding N5. Every employee write in the application goes through a server function that
-- uses the service-role client after checking the caller's role, validating input, enforcing the
-- offboarding and payroll-period rules and writing an audit entry. The only write the browser
-- makes directly is a per-employee shift start/end time from the work-hours dashboard.
--
-- Despite that, `authenticated` held INSERT, DELETE and UPDATE on a dozen employee columns (0038).
-- The row policies let a team manager through for anyone on the teams they manage, so a manager
-- could call the data API directly and change a report's join_date (payroll pro-ration),
-- notice_period_days, resignation_date, reporting_manager_id or skip_level_manager_id (approval
-- routing), delete the employee, or add employees, with none of the server-side checks and no audit.
--
-- Column privileges are removed with the table privileges, then only the shift columns are granted.
REVOKE INSERT, UPDATE, DELETE ON public.employees FROM authenticated;
GRANT UPDATE (shift_start_time, shift_end_time) ON public.employees TO authenticated;

-- =====================================================================================
-- 0056_lock_down_function_execute
-- =====================================================================================
-- 0056_lock_down_function_execute.sql
--
-- Audit finding N7, and the real state of F10 / migration 0030.
--
-- Postgres grants EXECUTE on every new function to PUBLIC, and anon inherits it. 0030 ran
-- `REVOKE EXECUTE ... FROM anon` on eight helpers; that removes only anon's explicit entry, so all
-- of them stayed callable by anonymous users (`=X` is still in each proacl). 28 SECURITY DEFINER
-- functions in this schema were callable through /rest/v1/rpc without signing in.
--
-- The dangerous one is trigger_scheduled_route(), which builds `app_base_url || _path` and sends the
-- job's cron bearer token in that request. With a path such as `@attacker.example/x` the URL's host
-- becomes the attacker's (`https://app@attacker.example/x`), so an anonymous caller could have the
-- database deliver the token, which authenticates every cron endpoint, to a server of their choice.
-- It is armed as soon as ops sets app_config.app_base_url, so this migration must be applied first.
--
-- 1. The function only ever needs to reach the cron routes; refuse any other path.
CREATE OR REPLACE FUNCTION public.trigger_scheduled_route(_job_name text, _path text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_base_url text;
  v_token text;
BEGIN
  IF _path IS NULL OR _path !~ '^/api/public/cron/[a-z0-9-]+$' THEN
    RAISE NOTICE 'trigger_scheduled_route(%): refusing path %, which is not a cron route', _job_name, _path;
    RETURN;
  END IF;

  SELECT value INTO v_base_url FROM public.app_config WHERE key = 'app_base_url';
  IF v_base_url IS NULL THEN
    RAISE NOTICE 'trigger_scheduled_route(%): app_base_url not configured, skipping', _job_name;
    RETURN;
  END IF;

  SELECT token INTO v_token FROM public.cron_secrets WHERE name = _job_name;
  IF v_token IS NULL THEN
    RAISE NOTICE 'trigger_scheduled_route(%): no cron_secrets token, skipping', _job_name;
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := v_base_url || _path,
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_token, 'Content-Type', 'application/json'),
    body := '{}'::jsonb
  );
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'trigger_scheduled_route(%) failed: %', _job_name, SQLERRM;
END;
$$;

-- 2. Every function in public: take EXECUTE away from PUBLIC and anon (so the revoke really bites),
--    keep it for the signed-in role, whose row policies call these helpers, and for the service role.
--    The two maintenance functions are for the scheduler and the service role only.
DO $$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proname
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind = 'f'
      -- Functions that belong to an extension (btree_gist installs ~200 into public) are the platform's,
      -- not the application's: on a hosted database they are owned by a superuser this role cannot revoke
      -- from, and they are not part of the application's surface.
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e'
      )
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig);
    IF f.proname IN ('trigger_scheduled_route', 'purge_stale_bulk_uploads') THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM authenticated', f.sig);
    ELSE
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig);
    END IF;
  END LOOP;
END
$$;

-- 3. The sign-in page asks, before anyone is signed in, whether sign-up is open.
GRANT EXECUTE ON FUNCTION public.signup_open() TO anon;

-- 4. Functions created later by this role are not callable by anonymous users unless granted.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon;

-- =====================================================================================
-- 0057_schedule_offboarding_and_approval_jobs
-- =====================================================================================
-- 0057_schedule_offboarding_and_approval_jobs.sql
--
-- Audit findings B9 and N8.
--
-- B9: `/api/public/cron/offboarding-advance` moves people from notice_period to clearance_pending
-- once their last working day arrives. It needs a token for the database scheduler and a schedule.
--
-- N8: `/api/public/cron/approval-timeouts` was scheduled only by the hosting platform (ADR 0006,
-- 01:15 UTC), which cannot be verified from this repository; there was no cron_secrets row and no
-- pg_cron entry. It is now also reachable from the database, like the other jobs. The sweep claims
-- each stage before acting, so an overlapping platform run is harmless; this one runs at 01:20 UTC.
--
-- Same pattern as 0039: inert (a NOTICE, no error) until app_config.app_base_url is set.
INSERT INTO public.cron_secrets (name) VALUES ('offboarding_advance') ON CONFLICT (name) DO NOTHING;
INSERT INTO public.cron_secrets (name) VALUES ('approval_timeouts') ON CONFLICT (name) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    -- Daily at 00:05 IST = 18:35 UTC the previous day.
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'offboarding-advance-daily') THEN
      PERFORM cron.unschedule('offboarding-advance-daily');
    END IF;
    PERFORM cron.schedule(
      'offboarding-advance-daily',
      '35 18 * * *',
      $job$SELECT public.trigger_scheduled_route('offboarding_advance', '/api/public/cron/offboarding-advance')$job$
    );

    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'approval-timeouts-daily') THEN
      PERFORM cron.unschedule('approval-timeouts-daily');
    END IF;
    PERFORM cron.schedule(
      'approval-timeouts-daily',
      '20 1 * * *',
      $job$SELECT public.trigger_scheduled_route('approval_timeouts', '/api/public/cron/approval-timeouts')$job$
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron registration skipped: %', SQLERRM;
END $$;

-- =====================================================================================
-- 0058_payout_and_ledger_integrity
-- =====================================================================================
-- 0058_payout_and_ledger_integrity.sql
--
-- Audit finding N9: integrity of the money-out and ledger tables added by 0051. The migration
-- declared dual control and double entry as CHECK constraints, but each had a gap the server (which
-- writes as the service role) could fall into or be steered through:
--
--   * dual control was only checked when an approver was present, so a batch could be approved or
--     disbursed with none;
--   * nothing stopped one payslip being paid in two batches, a payout of another amount, to another
--     person, or for a run that is still a draft;
--   * a journal entry's header totals were self-declared; its lines did not have to add up to them;
--   * a posted ledger entry, and a disbursed payout batch, could be rewritten or deleted.
--
-- These are enforced in the database because that is the last line of defence: application code
-- that gets a step wrong, or a direct write, must not be able to move or misstate money.

-- 1. Approval requires an approver. (NOT VALID applies it to new writes; VALIDATE checks any
--    existing rows and, if one violates it, leaves the constraint enforcing new writes only.)
ALTER TABLE public.payout_batches DROP CONSTRAINT IF EXISTS chk_payout_approval_required;
ALTER TABLE public.payout_batches
  ADD CONSTRAINT chk_payout_approval_required
  CHECK (status NOT IN ('approved', 'disbursed') OR approved_by IS NOT NULL) NOT VALID;
DO $$
BEGIN
  ALTER TABLE public.payout_batches VALIDATE CONSTRAINT chk_payout_approval_required;
EXCEPTION
  WHEN check_violation THEN
    RAISE NOTICE 'chk_payout_approval_required: existing payout batches violate it; enforced for new writes only';
END $$;

-- 2. A payout line must match the payslip it pays.
CREATE OR REPLACE FUNCTION public.guard_payout_transaction()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_employee uuid;
  v_net numeric;
  v_run_status text;
BEGIN
  SELECT s.employee_id, s.net_pay, r.status
    INTO v_employee, v_net, v_run_status
  FROM public.payslips s
  JOIN public.payroll_runs r ON r.id = s.payroll_run_id
  WHERE s.id = NEW.payslip_id;

  IF v_run_status NOT IN ('finalized', 'published') THEN
    RAISE EXCEPTION 'Cannot pay a payslip until its payroll run is finalized or published.'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.employee_id IS DISTINCT FROM v_employee THEN
    RAISE EXCEPTION 'This payout belongs to a different employee than the payslip it pays.'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.amount IS DISTINCT FROM v_net THEN
    RAISE EXCEPTION 'Payout amount % does not match the payslip net pay %.', NEW.amount, v_net
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status IN ('pending', 'processed', 'held') AND EXISTS (
    SELECT 1
    FROM public.payout_transactions t
    JOIN public.payout_batches b ON b.id = t.payout_batch_id
    WHERE t.payslip_id = NEW.payslip_id
      AND t.id <> NEW.id
      AND t.status IN ('pending', 'processed', 'held')
      AND b.status NOT IN ('rejected', 'cancelled')
  ) THEN
    RAISE EXCEPTION 'This payslip already has an active payout.' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payout_transactions_guard ON public.payout_transactions;
CREATE TRIGGER trg_payout_transactions_guard
  BEFORE INSERT OR UPDATE OF payslip_id, employee_id, amount, status ON public.payout_transactions
  FOR EACH ROW EXECUTE FUNCTION public.guard_payout_transaction();

-- 3. A disbursed batch is final. Only the outcome of each transfer (status, failure reason, UTR)
--    may still be recorded against it.
CREATE OR REPLACE FUNCTION public.prevent_disbursed_batch_mutation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'disbursed' THEN
      RAISE EXCEPTION 'A disbursed payout batch cannot be deleted.' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'disbursed'
     AND (to_jsonb(NEW) - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN
    RAISE EXCEPTION 'A disbursed payout batch cannot be changed.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payout_batches_final ON public.payout_batches;
CREATE TRIGGER trg_payout_batches_final
  BEFORE UPDATE OR DELETE ON public.payout_batches
  FOR EACH ROW EXECUTE FUNCTION public.prevent_disbursed_batch_mutation();

CREATE OR REPLACE FUNCTION public.prevent_disbursed_transaction_mutation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_batch_status text;
  v_batch uuid := COALESCE(NEW.payout_batch_id, OLD.payout_batch_id);
BEGIN
  SELECT status INTO v_batch_status FROM public.payout_batches WHERE id = v_batch;
  -- The batch row is already gone when this fires from a cascade; nothing left to protect.
  IF v_batch_status IS DISTINCT FROM 'disbursed' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'Transfers cannot be added to a disbursed payout batch.' USING ERRCODE = '23514';
  ELSIF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Transfers of a disbursed payout batch cannot be deleted.' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'failure_reason' - 'utr_reference')
     IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'failure_reason' - 'utr_reference') THEN
    RAISE EXCEPTION 'Transfers of a disbursed payout batch cannot be redirected or re-priced.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payout_transactions_final ON public.payout_transactions;
CREATE TRIGGER trg_payout_transactions_final
  BEFORE INSERT OR UPDATE OR DELETE ON public.payout_transactions
  FOR EACH ROW EXECUTE FUNCTION public.prevent_disbursed_transaction_mutation();

-- 4. The ledger. An entry is built up in separate requests (header, then lines), so it is checked at
--    the moment it is posted: its lines must add up to its header, debits equal to credits. Once
--    posted it is immutable, together with its lines.
CREATE OR REPLACE FUNCTION public.guard_journal_entry()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_debit numeric;
  v_credit numeric;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_posted THEN
      RAISE EXCEPTION 'Journal entries are created unposted and posted once their lines are added.'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.is_posted THEN
    RAISE EXCEPTION 'A posted journal entry cannot be changed or deleted.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF NEW.is_posted THEN
    SELECT COALESCE(SUM(amount) FILTER (WHERE line_type = 'debit'), 0),
           COALESCE(SUM(amount) FILTER (WHERE line_type = 'credit'), 0)
      INTO v_debit, v_credit
    FROM public.gl_journal_lines WHERE journal_entry_id = NEW.id;
    IF NOT (v_debit = v_credit AND v_debit = NEW.total_debit AND v_credit = NEW.total_credit) THEN
      RAISE EXCEPTION 'Journal entry % does not balance: header debit % / credit %, lines debit % / credit %.',
        NEW.entry_number, NEW.total_debit, NEW.total_credit, v_debit, v_credit
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_gl_journal_entries_guard ON public.gl_journal_entries;
CREATE TRIGGER trg_gl_journal_entries_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.gl_journal_entries
  FOR EACH ROW EXECUTE FUNCTION public.guard_journal_entry();

CREATE OR REPLACE FUNCTION public.guard_journal_line()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_posted boolean;
  v_entry uuid := COALESCE(NEW.journal_entry_id, OLD.journal_entry_id);
BEGIN
  -- When the entry itself is being deleted (cascade) it is already gone; nothing left to protect.
  SELECT is_posted INTO v_posted FROM public.gl_journal_entries WHERE id = v_entry;
  IF v_posted THEN
    RAISE EXCEPTION 'Lines of a posted journal entry cannot be changed.' USING ERRCODE = '23514';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_gl_journal_lines_guard ON public.gl_journal_lines;
CREATE TRIGGER trg_gl_journal_lines_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.gl_journal_lines
  FOR EACH ROW EXECUTE FUNCTION public.guard_journal_line();

-- The trigger functions above are called only by the database.
REVOKE EXECUTE ON FUNCTION public.guard_payout_transaction() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.prevent_disbursed_batch_mutation() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.prevent_disbursed_transaction_mutation() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_journal_entry() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_journal_line() FROM PUBLIC, anon, authenticated;

-- =====================================================================================
-- 0059_scheduled_route_failures_visible
-- =====================================================================================
-- 0059_scheduled_route_failures_visible.sql
--
-- Audit findings R1 / N8. trigger_scheduled_route() used to RAISE NOTICE and return when the base
-- URL or the job's token was missing (or, since 0056, when the path was not a cron route). A NOTICE
-- goes to the database log, which nobody watches, so a schedule that was never wired up looked
-- exactly like one that was fine. A skipped call now leaves a failed run in cron_job_runs, which the
-- System Health screen reads, once per reason per day so an hourly job does not bury the history.
CREATE OR REPLACE FUNCTION public.record_scheduled_route_failure(_job_name text, _reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.cron_job_runs (job_name, status, items_processed, started_at, completed_at, error_message)
  SELECT _job_name, 'failure', 0, now(), now(), _reason
  WHERE NOT EXISTS (
    SELECT 1 FROM public.cron_job_runs
    WHERE job_name = _job_name
      AND status = 'failure'
      AND error_message = _reason
      AND started_at > now() - interval '23 hours'
  );
EXCEPTION
  -- Reporting a problem must never be the thing that breaks the scheduler.
  WHEN OTHERS THEN
    RAISE NOTICE 'record_scheduled_route_failure(%) failed: %', _job_name, SQLERRM;
END;
$$;

CREATE OR REPLACE FUNCTION public.trigger_scheduled_route(_job_name text, _path text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_base_url text;
  v_token text;
  v_reason text;
BEGIN
  IF _path IS NULL OR _path !~ '^/api/public/cron/[a-z0-9-]+$' THEN
    v_reason := format('Refused: %L is not a cron route.', _path);
    RAISE NOTICE 'trigger_scheduled_route(%): %', _job_name, v_reason;
    PERFORM public.record_scheduled_route_failure(_job_name, v_reason);
    RETURN;
  END IF;

  SELECT value INTO v_base_url FROM public.app_config WHERE key = 'app_base_url';
  IF v_base_url IS NULL THEN
    v_reason := 'Not sent: app_base_url is not configured in app_config, so the schedule cannot reach the app.';
    RAISE NOTICE 'trigger_scheduled_route(%): %', _job_name, v_reason;
    PERFORM public.record_scheduled_route_failure(_job_name, v_reason);
    RETURN;
  END IF;

  SELECT token INTO v_token FROM public.cron_secrets WHERE name = _job_name;
  IF v_token IS NULL THEN
    v_reason := format('Not sent: there is no cron_secrets token for %L.', _job_name);
    RAISE NOTICE 'trigger_scheduled_route(%): %', _job_name, v_reason;
    PERFORM public.record_scheduled_route_failure(_job_name, v_reason);
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := v_base_url || _path,
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_token, 'Content-Type', 'application/json'),
    body := '{}'::jsonb
  );
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'trigger_scheduled_route(%) failed: %', _job_name, SQLERRM;
    PERFORM public.record_scheduled_route_failure(_job_name, format('Request could not be queued: %s', SQLERRM));
END;
$$;

-- Same privileges as the rest of the scheduler machinery (see 0056): the service role only.
REVOKE EXECUTE ON FUNCTION public.record_scheduled_route_failure(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_scheduled_route_failure(text, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.trigger_scheduled_route(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_scheduled_route(text, text) TO service_role;

-- =====================================================================================
-- POSTFLIGHT: the same checks as scripts/verify-production.sql (ids match), run before COMMIT.
-- Any mismatch raises an error, and the whole transaction, including every migration above, is undone.
-- =====================================================================================
DO $postflight$
DECLARE
  chk record;
  got text;
  failures text := '';
BEGIN
  FOR chk IN
    SELECT * FROM (VALUES
      ('A04', 'true', $q$select (to_regclass('public.leave_accrual_log') is not null and to_regclass('public.app_config') is not null)::text$q$),
      ('A05', 'true', $q$select (to_regclass('public.comp_off_credits') is not null)::text$q$),
      ('A06', 'true', $q$select (count(*) = 1)::text from information_schema.columns where table_schema='public' and table_name='teams' and column_name='department'$q$),
      ('A07', 'true', $q$select (count(*) = 1)::text from storage.buckets where id='branding'$q$),
      ('A08', 'true', $q$select (count(*) = 3)::text from information_schema.columns where table_schema='public' and table_name='employees' and column_name in ('bank_account_number','dob','tax_regime')$q$),
      ('A09', 'true', $q$select (to_regclass('public.employee_salary_history') is not null)::text$q$),
      ('A10', 'true', $q$select (to_regclass('public.work_patterns') is not null and to_regclass('public.work_session_corrections') is not null)::text$q$),
      ('A11', 'true', $q$select (count(*) = 4)::text from public.attendance_codes where short_code in ('SL','AL','UL','ABS')$q$),
      ('A12', 'true', $q$select (to_regclass('public.employee_tax_declarations') is not null and to_regclass('public.payroll_ytd_accumulators') is not null)::text$q$),
      ('A13', 'true', $q$select (to_regclass('public.payout_batches') is not null and to_regclass('public.gl_journal_lines') is not null)::text$q$),
      ('A14', 'true', $q$select (count(*) = 1)::text from pg_trigger where tgname='trg_payroll_runs_scope_overlap'$q$),
      ('A15', 'false', $q$select (has_table_privilege('authenticated','public.audit_logs','INSERT') or has_table_privilege('authenticated','public.audit_logs','DELETE'))::text$q$),
      ('A16', 'false', $q$select (prosrc like '%manager%')::text from pg_proc where proname='is_admin' and pronamespace='public'::regnamespace$q$),
      ('A17', 'false', $q$select (has_table_privilege('authenticated','public.employees','INSERT') or has_table_privilege('authenticated','public.employees','DELETE'))::text$q$),
      ('A18', 'false', $q$select has_column_privilege('authenticated','public.employees','join_date','UPDATE')::text$q$),
      ('A19', 'false', $q$select has_function_privilege('anon','public.trigger_scheduled_route(text,text)','EXECUTE')::text$q$),
      ('A20', '2', $q$select count(*)::text from cron.job where jobname in ('offboarding-advance-daily','approval-timeouts-daily')$q$),
      ('A21', 'true', $q$select (count(*) = 1)::text from pg_constraint where conname='chk_payout_approval_required'$q$),
      ('A22', 'true', $q$select (to_regprocedure('public.record_scheduled_route_failure(text,text)') is not null)::text$q$),
      ('B01', 'none', $q$select coalesce(string_agg(a.attname, ',' order by a.attname), 'none')
         from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
         where n.nspname='public' and c.relname='employees' and a.attnum>0 and not a.attisdropped
           and a.attname in ('base_salary','pan','uan','esi_number','monthly_tds','bank_name','bank_account_number','bank_ifsc','bank_account_holder_name','dob','gender','emergency_contact_name','emergency_contact_phone','current_address','permanent_address','tax_regime')
           and has_column_privilege('authenticated','public.employees',a.attname,'SELECT')$q$),
      ('B02', 'none', $q$select coalesce(string_agg(c.relname, ',' order by c.relname), 'none') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity$q$),
      ('B03', 'none', $q$select coalesce(string_agg(tablename||'.'||policyname, ', '), 'none') from pg_policies where schemaname='public' and roles && array['anon','public']::name[]$q$),
      ('B04', 'signup_open', $q$select coalesce(string_agg(distinct p.proname, ',' order by p.proname), 'none') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and has_function_privilege('anon', p.oid, 'EXECUTE') and not exists (select 1 from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e')$q$),
      ('B05', 'none', $q$select coalesce(string_agg(c.relname||':'||r.rolname, ', '), 'none') from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join (values ('anon'),('authenticated')) r(rolname) where n.nspname='public' and c.relkind='r' and has_table_privilege(r.rolname, c.oid, 'TRUNCATE')$q$),
      ('C04', 'approval_timeouts,leave_accrual,leave_rollover,offboarding_advance,work_sessions', $q$select coalesce(string_agg(name, ',' order by name), 'none') from public.cron_secrets$q$)
    ) AS t(id, expected, sql)
  LOOP
    BEGIN
      EXECUTE chk.sql INTO got;
    EXCEPTION WHEN OTHERS THEN
      got := 'ERROR: ' || SQLERRM;
    END;
    IF got IS DISTINCT FROM chk.expected THEN
      failures := failures || format(E'\n  %s: expected [%s], found [%s]', chk.id, chk.expected, left(got, 300));
    END IF;
  END LOOP;

  IF failures <> '' THEN
    RAISE EXCEPTION E'Postflight failed, so nothing was applied. Send this back:%', failures;
  END IF;
  RAISE NOTICE 'Postflight passed.';
END
$postflight$;

-- =====================================================================================
-- TRACKER: record what was applied, in the shape drizzle's migrator records it (sha256 of the file,
-- and the journal timestamp). Informational: drizzle decides what to run from the newest timestamp only.
-- Skipped, with a notice, if the table is missing or shaped differently. It cannot fail the script.
-- =====================================================================================
DO $tracker$
BEGIN
  IF to_regclass('drizzle.__drizzle_migrations') IS NULL THEN
    RAISE NOTICE 'drizzle.__drizzle_migrations not found; tracker step skipped.';
    RETURN;
  END IF;
  INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
  SELECT v.hash, v.created_at
  FROM (VALUES
    ('739cff4ab7c8c42b7fbe55eb78f20f6d8b77b67730c33791b3face9a0efe5621', 1789712200000::bigint),
    ('f66c78670b006f31453dafd860745818690a4cce38edc5b95a256545f0105011', 1789712300000),
    ('1f99a8137bb1528a897617fcf0211102f2f055dd3c743e96f476a15ac600d8e4', 1789712400000),
    ('d80d8590cb79f8c616d46a787c58cac198ee0e59c2488f1202f03d168d67aa98', 1789712500000),
    ('8f2b7f721b841c93bb296914b118ec9e7a29a584bde4a3118795a9c4a8ffe7fd', 1789712600000),
    ('b2fd92c3f47095fb75a33b211d2657c26d4041e97d4054b5562770ed928f6df8', 1789712700000),
    ('47d2508d13bce2966a0f7e53554077eaedddfa55147fe2eccf86660914eb3d12', 1789712800000),
    ('d6717a4129720370799552b7a4b13d33e85db53f3d7879db8aab937d258e6e65', 1789712900000),
    ('a7a2e13e07e5ffbbbf253912aa61558ad263d07f26d55dabe01682a8b92cb987', 1789713000000),
    ('2c56cdc063642c941fb6db90c6451c518a31034d8d9d9524492143d5c0586cc6', 1789713100000),
    ('730247eb57384c8436037e8bb87e082490e7f0da10272e958a623f311b267710', 1789713200000),
    ('220100082b8dbc4ae13c1c4eb25a356a3d27ef1dc36408562bc79c97cc83874a', 1789713300000),
    ('ecd6286b8cee90ffec09d4d9d85966fb07bedb49fa8934f6729b6f50c72c1553', 1789713400000),
    ('b03df2d3602b34c54396a9c2a6db13c81b854ce5160f4f9471f44c23d81645dd', 1790683200000),
    ('0b26d6f472c11a14f96e8f6f9d6e7d41aeddb2a90df01013eed12db95eaf83eb', 1790683300000),
    ('2bf7a62fe06750ad0e3db0050c8a41f4f813d4e9dffdaf8aab2ad12bc7233ca2', 1790683400000),
    ('f2b475f30803beebe9280808b5765d0d7168f969bd3e9f32cff804b72b8e231d', 1790683500000),
    ('627c27bff4f84a97c1bb8e4e19edab5dd0b7227e53610541127e50d900dbb0ca', 1790683600000),
    ('b07a67b323c2f5018966c583a7698f31a525bcd8e54c578cc45e1c2e598fdb98', 1790683700000),
    ('e91fb7ca77bc9175b161f471e64cb0b518e1a9ceecc768be2027a191130402b4', 1790683800000)
  ) AS v(hash, created_at)
  WHERE NOT EXISTS (
    SELECT 1 FROM drizzle.__drizzle_migrations m WHERE m.hash = v.hash OR m.created_at = v.created_at
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Tracker step skipped: %', SQLERRM;
END
$tracker$;

COMMIT;

SELECT 'Caught up through 0059. Now run scripts/verify-production.sql and send back the table.' AS result;
