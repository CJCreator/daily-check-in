-- 0122: One-Time Earnings and Payroll Adjustments (CONTEXT.md).
--
-- payroll_one_time_lines  one row per non-recurring line paid or recovered in a payroll run:
--   kind       bonus | arrears | incentive | adjustment
--   direction  credit (paid on top of gross, taxable) | deduction (recovered from net pay)
--   amount     INR, always above zero
--   reason     required, 5 to 500 characters
--
-- Two ways a line comes to exist:
--   * HR adds it to a DRAFT run: payroll_run_id is that run, source_run_id is NULL.
--   * HR raises a Payroll Adjustment against a PUBLISHED run: source_run_id is that run and
--     payroll_run_id is NULL ("pending"). The next draft run calculated for the employee claims
--     it by setting payroll_run_id (and claimed_at). A row is claimed by exactly one run, so it
--     is never applied twice. Deleting that draft run releases the claim back to pending.
--
-- Guards that hold for the service role too (trigger below):
--   * lines can only be added to, claimed into, released from or removed from a draft run;
--   * an adjustment can only be raised against a published run;
--   * employee, kind, direction, amount, reason, source run and creator never change.
-- Payroll runs and employees that have lines cannot be deleted (ON DELETE RESTRICT); the server
-- removes a draft run's own lines and releases its claimed adjustments before deleting it.
--
-- Reads and writes go only through server functions using the service role. Browser roles hold no
-- privileges and RLS is enabled with no policies, so a signed-in browser sees nothing.
--
-- Before this runs, payroll runs calculate exactly as before (no lines), and adding a line is
-- refused with a message saying this database update has to be applied first.
--
-- Rollback:
--   DROP TABLE IF EXISTS public.payroll_one_time_lines;
--   DROP FUNCTION IF EXISTS public.guard_payroll_one_time_line();

CREATE TABLE IF NOT EXISTS public.payroll_one_time_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  kind text NOT NULL,
  direction text NOT NULL,
  amount numeric(12, 2) NOT NULL,
  reason text NOT NULL,
  -- The run the line is paid or recovered in. NULL only for a pending Payroll Adjustment.
  payroll_run_id uuid REFERENCES public.payroll_runs(id) ON DELETE RESTRICT,
  -- The published run a Payroll Adjustment was raised against. NULL for a line added to a draft run.
  source_run_id uuid REFERENCES public.payroll_runs(id) ON DELETE RESTRICT,
  claimed_at timestamptz,
  -- auth.users id of the HR user who added the line.
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payroll_one_time_lines_kind CHECK (
    kind IN ('bonus', 'arrears', 'incentive', 'adjustment')
  ),
  CONSTRAINT payroll_one_time_lines_direction CHECK (
    direction IN ('credit', 'deduction')
  ),
  CONSTRAINT payroll_one_time_lines_amount CHECK (
    amount > 0 AND amount <= 100000000
  ),
  CONSTRAINT payroll_one_time_lines_reason CHECK (
    length(btrim(reason)) >= 5 AND length(reason) <= 500
  ),
  CONSTRAINT payroll_one_time_lines_has_run CHECK (
    payroll_run_id IS NOT NULL OR source_run_id IS NOT NULL
  ),
  CONSTRAINT payroll_one_time_lines_adjustment_source CHECK (
    source_run_id IS NULL OR kind = 'adjustment'
  ),
  CONSTRAINT payroll_one_time_lines_not_same_run CHECK (
    source_run_id IS NULL OR payroll_run_id IS DISTINCT FROM source_run_id
  )
);

CREATE INDEX IF NOT EXISTS payroll_one_time_lines_run_idx
  ON public.payroll_one_time_lines (payroll_run_id, employee_id);
CREATE INDEX IF NOT EXISTS payroll_one_time_lines_pending_idx
  ON public.payroll_one_time_lines (employee_id)
  WHERE payroll_run_id IS NULL;
CREATE INDEX IF NOT EXISTS payroll_one_time_lines_source_idx
  ON public.payroll_one_time_lines (source_run_id)
  WHERE source_run_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.guard_payroll_one_time_line()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  _status text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.payroll_run_id IS NOT NULL THEN
      SELECT status INTO _status FROM payroll_runs WHERE id = NEW.payroll_run_id FOR SHARE;
      IF _status IS DISTINCT FROM 'draft' THEN
        RAISE EXCEPTION 'One-time lines can only be added to a draft payroll run.';
      END IF;
    END IF;
    IF NEW.source_run_id IS NOT NULL THEN
      SELECT status INTO _status FROM payroll_runs WHERE id = NEW.source_run_id FOR SHARE;
      IF _status IS DISTINCT FROM 'published' THEN
        RAISE EXCEPTION 'A payroll adjustment can only be raised against a published payroll run.';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.payroll_run_id IS NOT NULL THEN
      SELECT status INTO _status FROM payroll_runs WHERE id = OLD.payroll_run_id FOR SHARE;
      IF _status IS NOT NULL AND _status <> 'draft' THEN
        RAISE EXCEPTION 'This one-time line belongs to a locked payroll run and cannot be removed.';
      END IF;
    END IF;
    RETURN OLD;
  END IF;

  -- UPDATE: only claiming or releasing a Payroll Adjustment is allowed.
  IF NEW.employee_id IS DISTINCT FROM OLD.employee_id
    OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.direction IS DISTINCT FROM OLD.direction
    OR NEW.amount IS DISTINCT FROM OLD.amount
    OR NEW.reason IS DISTINCT FROM OLD.reason
    OR NEW.source_run_id IS DISTINCT FROM OLD.source_run_id
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'The details of a one-time line cannot be edited. Remove it and add a new one.';
  END IF;
  IF NEW.payroll_run_id IS DISTINCT FROM OLD.payroll_run_id THEN
    IF OLD.source_run_id IS NULL THEN
      RAISE EXCEPTION 'Only a payroll adjustment can move between payroll runs.';
    END IF;
    IF OLD.payroll_run_id IS NOT NULL THEN
      SELECT status INTO _status FROM payroll_runs WHERE id = OLD.payroll_run_id FOR SHARE;
      IF _status IS NOT NULL AND _status <> 'draft' THEN
        RAISE EXCEPTION 'This payroll adjustment was paid in a locked payroll run.';
      END IF;
    END IF;
    IF NEW.payroll_run_id IS NOT NULL THEN
      SELECT status INTO _status FROM payroll_runs WHERE id = NEW.payroll_run_id FOR SHARE;
      IF _status IS DISTINCT FROM 'draft' THEN
        RAISE EXCEPTION 'A payroll adjustment can only be picked up by a draft payroll run.';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payroll_one_time_lines_guard ON public.payroll_one_time_lines;
CREATE TRIGGER payroll_one_time_lines_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.payroll_one_time_lines
  FOR EACH ROW EXECUTE FUNCTION public.guard_payroll_one_time_line();

ALTER TABLE public.payroll_one_time_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payroll_one_time_lines FROM anon, authenticated;
GRANT ALL ON public.payroll_one_time_lines TO service_role;
