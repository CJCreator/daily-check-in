-- -----------------------------------------------------------------------------
-- 0104. Overtime Allowance & Approved Overtime Hours on Payslips
-- -----------------------------------------------------------------------------

ALTER TABLE public.payslips
  ADD COLUMN IF NOT EXISTS overtime_hours NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS overtime_allowance NUMERIC DEFAULT 0;
