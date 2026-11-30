-- 0118: run the monthly leave accrual at 00:10 IST on the 1st of every month, February included.
--
-- 0039 scheduled 'leave-accrual-monthly' at '40 18 28-31 * *' (18:40 UTC = 00:10 IST the next day)
-- with the guard  extract(day from (now() + interval '1 day') at time zone 'Asia/Kolkata') = 1.
-- At 18:40 UTC it is already the next day in IST, so the extra "+ 1 day" looked two days ahead:
--   * in 30- and 31-day months it fired at 00:10 IST on the LAST day of the month, not the 1st;
--   * in a 28-day February it never fired: the earliest run (Feb 28 18:40 UTC) is already Mar 1 in
--     IST, and Mar 2 is not the 1st. February's accrual was skipped.
--
-- This migration replaces the job with a daily run at 18:40 UTC (00:10 IST the next day) that calls
-- the route only when the IST date is the 1st. The route credits the IST month it runs in, which is
-- now the month that has just started.
--
-- Switch-over: the old job already credited the month it fired in (on its last day). The new job
-- credits each month on its 1st. Credits are claimed per (employee, code, year, month) in
-- leave_accrual_log (0039, accrue_leave_slot in 0080), so a month is never credited twice whichever
-- job, or the daily GitHub workflow call, runs it. A month the old job skipped (a 28-day February) is
-- not backfilled here.
--
-- Same skip-gracefully pattern as 0039: no pg_cron, no change.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'leave-accrual-monthly') THEN
      PERFORM cron.unschedule('leave-accrual-monthly');
    END IF;
    PERFORM cron.schedule(
      'leave-accrual-monthly',
      '40 18 * * *',
      $job$SELECT public.trigger_scheduled_route('leave_accrual', '/api/public/cron/leave-accrual') WHERE extract(day from now() at time zone 'Asia/Kolkata') = 1$job$
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron registration skipped: %', SQLERRM;
END $$;
