-- Offboarding columns were added without column-level grants, so any client read
-- selecting them fails with 403 even for HR Admin. base_salary stays revoked on purpose.
GRANT SELECT, UPDATE (offboarding_status, resignation_date, last_working_day, notice_period_days, exit_reason)
  ON public.employees TO authenticated;
GRANT ALL ON public.employees TO service_role;