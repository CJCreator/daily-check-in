ALTER TABLE public.leave_rules
ADD COLUMN IF NOT EXISTS sandwich_rule_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE public.payslips
  ADD COLUMN IF NOT EXISTS overtime_hours NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS overtime_allowance NUMERIC DEFAULT 0;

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

ALTER TABLE public.comp_off_credits
  DROP CONSTRAINT IF EXISTS comp_off_credits_status_check;
ALTER TABLE public.comp_off_credits
  ADD CONSTRAINT comp_off_credits_status_check
  CHECK (status IN ('pending', 'approved', 'rejected', 'expired'));

ALTER TABLE public.attendance_entries
  ADD COLUMN IF NOT EXISTS slot text NOT NULL DEFAULT 'full_day'
  CHECK (slot IN ('full_day', 'first_half', 'second_half'));
ALTER TABLE public.leave_requests
  ADD COLUMN IF NOT EXISTS slot text NOT NULL DEFAULT 'full_day'
  CHECK (slot IN ('full_day', 'first_half', 'second_half'));
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_entries_employee_id_date_key') THEN
    ALTER TABLE public.attendance_entries DROP CONSTRAINT attendance_entries_employee_id_date_key;
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_entries_employee_id_date_slot_key') THEN
    ALTER TABLE public.attendance_entries
      ADD CONSTRAINT attendance_entries_employee_id_date_slot_key UNIQUE (employee_id, date, slot);
  END IF;
END $$;

ALTER TABLE public.employee_tax_declarations
  ADD COLUMN IF NOT EXISTS section_80c_verified numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS section_80d_verified numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS section_80ccd_1b_verified numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS section_80e_verified numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS section_80g_verified numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS section_80tta_verified numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS section_24b_verified numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS annual_rent_paid_verified numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS other_exemptions_verified numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS proof_documents jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS verification_status text DEFAULT 'pending'
    CHECK (verification_status IN ('pending', 'verified', 'rejected', 'partially_verified'));
ALTER TABLE public.company_profile
  ADD COLUMN IF NOT EXISTS tax_verification_cutoff_date text DEFAULT '02-15';