-- Leave: remember the carry limit that applied when each year's days were carried.
--
-- HR may raise the carry limit at any time, and the new limit applies at the next year end only.
-- The year-end rollover writes the limit here, so a later change to last year's leave moves the
-- carried days only within it. Rows with no record (NULL) never have their carried days raised.
--
-- The app works without this column, so either order is safe. Safe to run again.
-- Rollback: ALTER TABLE public.leave_balances DROP COLUMN IF EXISTS carry_limit;
ALTER TABLE public.leave_balances ADD COLUMN IF NOT EXISTS carry_limit numeric;

COMMENT ON COLUMN public.leave_balances.carry_limit IS
  'Carry-forward limit in force when this year''s carried days were set at the year-end rollover.';
