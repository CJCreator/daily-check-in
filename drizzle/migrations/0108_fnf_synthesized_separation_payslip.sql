-- 0104: F&F Synthesized Separation Payslips & Off-Cycle Disbursement
-- 1. Add disbursement_channel column to payslips (default 'regular_cycle')
-- 2. Make payroll_run_id nullable so synthesized off-cycle payslips can exist independently
-- 3. Update guard_payslip_finalized to make off_cycle_settlement payslips strictly immutable

ALTER TABLE public.payslips
  ADD COLUMN IF NOT EXISTS disbursement_channel text NOT NULL DEFAULT 'regular_cycle';

ALTER TABLE public.payslips
  ALTER COLUMN payroll_run_id DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.guard_payslip_finalized()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_old_status text;
  v_new_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.disbursement_channel = 'off_cycle_settlement' THEN
      RAISE EXCEPTION 'Cannot delete an off-cycle settlement separation payslip.';
    END IF;
    IF OLD.payroll_run_id IS NOT NULL THEN
      SELECT status INTO v_old_status FROM public.payroll_runs WHERE id = OLD.payroll_run_id;
      IF v_old_status = 'finalized' THEN
        RAISE EXCEPTION 'Cannot delete payslips of a finalized payroll run.';
      END IF;
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.payroll_run_id IS NOT NULL THEN
    SELECT status INTO v_new_status FROM public.payroll_runs WHERE id = NEW.payroll_run_id;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF v_new_status IN ('finalized', 'published') THEN
      RAISE EXCEPTION 'Cannot add payslips to a finalized payroll run.';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE. A payslip cannot move into a locked run either.
  IF OLD.payroll_run_id IS DISTINCT FROM NEW.payroll_run_id
     AND v_new_status IN ('finalized', 'published') THEN
    RAISE EXCEPTION 'Cannot add payslips to a finalized payroll run.';
  END IF;

  IF OLD.disbursement_channel = 'off_cycle_settlement' THEN
    IF NEW.pdf_url IS NOT NULL
       AND (to_jsonb(NEW) - 'pdf_url') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'pdf_url') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Cannot modify an off-cycle settlement separation payslip.';
  END IF;

  IF OLD.payroll_run_id IS NOT NULL THEN
    SELECT status INTO v_old_status FROM public.payroll_runs WHERE id = OLD.payroll_run_id;
    IF v_old_status = 'finalized' THEN
      IF NEW.pdf_url IS NOT NULL
         AND (to_jsonb(NEW) - 'pdf_url') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'pdf_url') THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'Cannot modify payslips of a finalized payroll run.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
