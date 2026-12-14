-- 0148: once a run is published, a payslip's PDF path can be filled in only on its own.
--
-- 0142 allowed any change on a published run's payslip when pdf_url went from empty to set, so a
-- caller could change amounts in the same update as the PDF path. The publish step writes pdf_url
-- alone (payroll.server.ts setPdfUrl), so this version requires every other column to stay the same
-- in that case. Every other branch is copied unchanged from 0142.
--
-- The search_path setting is repeated in the definition below on purpose: CREATE OR REPLACE would
-- otherwise drop the setting that 0143 applied with ALTER FUNCTION.
--
-- Rollback: re-run the CREATE OR REPLACE body from 0142_pii_anonymise_more.sql (without the pdf change).

CREATE OR REPLACE FUNCTION public.prevent_published_payslip_mutation()
RETURNS trigger LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- 0142: anonymisation may blank identity columns only (see pii_anonymise_exempt).
  IF TG_OP = 'UPDATE' THEN
    IF public.pii_anonymise_exempt(OLD.employee_id, to_jsonb(OLD), to_jsonb(NEW), ARRAY['employee_name', 'pan', 'uan', 'esi_number', 'pdf_url', 'updated_at']) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF public.run_is_published(OLD.payroll_run_id) THEN
      RAISE EXCEPTION 'Cannot delete payslips belonging to a published payroll run.';
    END IF;
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    IF public.run_is_published(OLD.payroll_run_id) THEN
      IF (OLD.pdf_url IS NULL OR OLD.pdf_url = '') AND NEW.pdf_url IS NOT NULL THEN
        -- 0148: the publish step may store the PDF path only; every other column must be unchanged.
        IF (to_jsonb(NEW) - 'pdf_url') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'pdf_url') THEN
          NULL;
        ELSE
          RAISE EXCEPTION 'Cannot modify payslips belonging to a published payroll run.';
        END IF;
      ELSE
        RAISE EXCEPTION 'Cannot modify payslips belonging to a published payroll run.';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$;
