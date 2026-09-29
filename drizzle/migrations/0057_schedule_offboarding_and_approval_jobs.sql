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
