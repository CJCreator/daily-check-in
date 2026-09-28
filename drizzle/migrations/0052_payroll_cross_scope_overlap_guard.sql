CREATE OR REPLACE FUNCTION public.prevent_payroll_run_scope_overlap()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.payroll_runs r
    WHERE r.id <> NEW.id
      AND daterange(r.period_start, r.period_end, '[]') && daterange(NEW.period_start, NEW.period_end, '[]')
      AND (r.team_id IS NULL OR NEW.team_id IS NULL OR r.team_id = NEW.team_id)
  ) THEN
    RAISE EXCEPTION 'Another payroll run already covers these dates for the same people. Remove or reuse it first.'
      USING ERRCODE = '23P01';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_payroll_runs_scope_overlap ON public.payroll_runs;
CREATE TRIGGER trg_payroll_runs_scope_overlap
BEFORE INSERT OR UPDATE OF period_start, period_end, team_id, status ON public.payroll_runs
FOR EACH ROW EXECUTE FUNCTION public.prevent_payroll_run_scope_overlap();

CREATE OR REPLACE FUNCTION public.prevent_payslip_period_overlap()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.payslips p
    WHERE p.employee_id = NEW.employee_id
      AND p.payroll_run_id <> NEW.payroll_run_id
      AND daterange(p.period_start, p.period_end, '[]') && daterange(NEW.period_start, NEW.period_end, '[]')
  ) THEN
    RAISE EXCEPTION 'This employee already has a payslip for overlapping dates in another payroll run.'
      USING ERRCODE = '23P01';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_payslips_period_overlap ON public.payslips;
CREATE TRIGGER trg_payslips_period_overlap
BEFORE INSERT OR UPDATE OF employee_id, period_start, period_end, payroll_run_id ON public.payslips
FOR EACH ROW EXECUTE FUNCTION public.prevent_payslip_period_overlap();
