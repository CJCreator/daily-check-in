-- 0159: Saving the PDF link on a published payslip may change the link and nothing else (ADR 0013).
--
-- prevent_published_payslip_mutation let any update through as long as it also filled an empty
-- pdf_url, so amounts could be changed in the same statement. Now only pdf_url and updated_at may
-- differ. The anonymisation exemption from 0142 is unchanged.
--
-- Safe before and after: the app only ever writes pdf_url at this step.
--
-- Rollback: re-run the prevent_published_payslip_mutation block from 0142_pii_anonymise_more.sql.

CREATE OR REPLACE FUNCTION public.prevent_published_payslip_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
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
      -- Filling an empty link while publishing, with every other column as it was.
      IF NOT (
        coalesce(OLD.pdf_url, '') = ''
        AND NEW.pdf_url IS NOT NULL
        AND (to_jsonb(NEW) - ARRAY['pdf_url', 'updated_at'])
            IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['pdf_url', 'updated_at'])
      ) THEN
        RAISE EXCEPTION 'Cannot modify payslips belonging to a published payroll run.';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.prevent_published_payslip_mutation() FROM PUBLIC, anon, authenticated;
