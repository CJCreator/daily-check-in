-- 0139: schedule the daily overdue Full & Final alert (/api/public/cron/fnf-overdue).
-- Same pattern as 0094 (probation-review): seeds the route's cron secret and registers a daily
-- pg_cron job. Inert (a NOTICE, no error) without pg_cron or until app_config.app_base_url is set.
-- The app works before this migration: the route only runs when something calls it with a secret.
--
-- Rollback:
--   SELECT cron.unschedule('fnf-overdue-daily');
--   DELETE FROM public.cron_secrets WHERE name = 'fnf_overdue';

INSERT INTO public.cron_secrets (name) VALUES ('fnf_overdue') ON CONFLICT (name) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    -- Daily at 09:15 IST = 03:45 UTC.
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'fnf-overdue-daily') THEN
      PERFORM cron.unschedule('fnf-overdue-daily');
    END IF;
    PERFORM cron.schedule(
      'fnf-overdue-daily',
      '45 3 * * *',
      $job$SELECT public.trigger_scheduled_route('fnf_overdue', '/api/public/cron/fnf-overdue')$job$
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron registration skipped: %', SQLERRM;
END $$;
