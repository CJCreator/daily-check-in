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
