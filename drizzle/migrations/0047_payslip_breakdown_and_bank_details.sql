-- -----------------------------------------------------------------------------
-- 0047. Payslip Earnings Breakdown & Employee Bank Details
-- -----------------------------------------------------------------------------

-- 1. Persist granular earnings components on payslips
ALTER TABLE public.payslips
  ADD COLUMN IF NOT EXISTS hra NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS special_allowance NUMERIC DEFAULT 0;

-- 2. Add banking details on employees for direct salary credit disbursement
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS bank_name TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS bank_account_number TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS bank_ifsc TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS bank_account_holder_name TEXT DEFAULT NULL;
