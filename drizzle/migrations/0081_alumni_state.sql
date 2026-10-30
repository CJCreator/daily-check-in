-- -----------------------------------------------------------------------------
-- 0081. Alumni state and the 90-day portal window (decision D6, WP 4.8).
--
-- At final settlement an employee moves to offboarding_status 'alumni' with
-- alumni_access_until = settlement time + alumni_portal_days (default 90). The login is
-- no longer banned at settlement. The daily alumni-expiry job bans the login once the
-- window has passed and moves the row to settled_and_archived.
--
-- alumni_access_active now reads alumni_access_until for 'alumni' rows. Before this
-- migration it returned true for any status other than settled_and_archived, so an
-- 'alumni' row would never have closed.
-- -----------------------------------------------------------------------------

-- 1. The window end, and the new status in the check constraint.
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS alumni_access_until timestamptz;

ALTER TABLE public.employees
  DROP CONSTRAINT IF EXISTS employees_offboarding_status_check;

ALTER TABLE public.employees
  ADD CONSTRAINT employees_offboarding_status_check
  CHECK (offboarding_status IN (
    'active',
    'notice_period',
    'clearance_pending',
    'settlement_drafted',
    'alumni',
    'settled_and_archived'
  ));

CREATE INDEX IF NOT EXISTS employees_alumni_access_until_idx
  ON public.employees (alumni_access_until)
  WHERE offboarding_status = 'alumni';

-- 2. The RLS window reads the right column for alumni rows.
CREATE OR REPLACE FUNCTION public.alumni_access_active(_employee_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN e.offboarding_status = 'alumni' THEN
      e.alumni_access_until IS NOT NULL AND now() <= e.alumni_access_until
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

-- 3. Daily scheduler for /api/public/cron/alumni-expiry, same pattern as 0057.
-- Inert (a NOTICE, no error) until app_config.app_base_url is set.
INSERT INTO public.cron_secrets (name) VALUES ('alumni_expiry') ON CONFLICT (name) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    -- Daily at 00:10 IST = 18:40 UTC the previous day.
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'alumni-expiry-daily') THEN
      PERFORM cron.unschedule('alumni-expiry-daily');
    END IF;
    PERFORM cron.schedule(
      'alumni-expiry-daily',
      '40 18 * * *',
      $job$SELECT public.trigger_scheduled_route('alumni_expiry', '/api/public/cron/alumni-expiry')$job$
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron registration skipped: %', SQLERRM;
END $$;
