-- 0169: run the leave credit every day, not only on the 1st.
--
-- What: reschedules 'leave-accrual-monthly' (0118) without its "IST date is the 1st" guard. The job
-- name stays, so anything that looks it up still finds it.
-- Why: someone added after the 1st got no leave for that month, and a failed run on the 1st was
-- never retried (issue 31). Each (employee, code, year, month) is still credited once, claimed in
-- leave_accrual_log, and a mid-month joiner gets the pro rata share the app already works out.
-- Undo: re-run 0118.
-- Without pg_cron, no change.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'leave-accrual-monthly') THEN
      PERFORM cron.unschedule('leave-accrual-monthly');
    END IF;
    PERFORM cron.schedule(
      'leave-accrual-monthly',
      '40 18 * * *',
      $job$SELECT public.trigger_scheduled_route('leave_accrual', '/api/public/cron/leave-accrual')$job$
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron registration skipped: %', SQLERRM;
END $$;
