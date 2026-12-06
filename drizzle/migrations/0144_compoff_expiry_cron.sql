-- 0144: Schedule the daily comp-off expiry sweep (/api/public/cron/compoff-expiry).
-- The route existed and its cron secret was seeded by 0106, but no pg_cron job was registered, so
-- expired comp-off balances were only swept when someone ran the route by hand.
-- Same pattern as 0139. Inert (a NOTICE, no error) without pg_cron.
--
-- Rollback:
--   SELECT cron.unschedule('compoff-expiry-daily');

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    -- Daily at 08:50 IST = 03:20 UTC.
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'compoff-expiry-daily') THEN
      PERFORM cron.unschedule('compoff-expiry-daily');
    END IF;
    PERFORM cron.schedule(
      'compoff-expiry-daily',
      '20 3 * * *',
      $job$SELECT public.trigger_scheduled_route('compoff_expiry', '/api/public/cron/compoff-expiry')$job$
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron registration skipped: %', SQLERRM;
END $$;
