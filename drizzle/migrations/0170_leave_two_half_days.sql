-- 0170: morning leave and afternoon leave can both be booked on one day.
--
-- What: replaces the one-active-request-per-day index from 0003 with two: at most one request may
-- cover the morning, and at most one the afternoon. A full day covers both, so it still clashes
-- with either half.
-- Why: the app allows the two halves (0110 added the slot) but the old index refused the second
-- (issue 34). Every row that satisfies the old index satisfies these, so existing data cannot fail.
-- Undo (fails if two halves of one day are now both active):
--   CREATE UNIQUE INDEX leave_requests_active_day ON public.leave_requests (employee_id, date)
--     WHERE status IN ('pending', 'approved');
--   DROP INDEX public.leave_requests_active_morning, public.leave_requests_active_afternoon;

CREATE UNIQUE INDEX IF NOT EXISTS leave_requests_active_morning
  ON public.leave_requests (employee_id, date)
  WHERE status IN ('pending', 'approved') AND slot IN ('full_day', 'first_half');

CREATE UNIQUE INDEX IF NOT EXISTS leave_requests_active_afternoon
  ON public.leave_requests (employee_id, date)
  WHERE status IN ('pending', 'approved') AND slot IN ('full_day', 'second_half');

DROP INDEX IF EXISTS public.leave_requests_active_day;
