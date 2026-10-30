-- 0087: payroll lock scope and the re-run message.
--
-- 1. Leave cancellation (0083, 0086). A date is locked when ANY finalized or published payroll run
--    covers it, whatever the employee. Before, the lock needed a payslip for the employee in the run.
--    payroll_locked_for keeps its signature; _employee_id is no longer used. Matches payrollLockState
--    (attendance-correction.server.ts). transition_cancellation and transition_request are unchanged
--    and call this function by name.
--
-- 2. Publish refusal (0082). A run finalized before the second-person rule has no prepared_by_user_id
--    and cannot be published. The message now says to re-run payroll. Only the message text changes;
--    the body is copied in full from 0082.

-- 1. Lock scope -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.payroll_locked_for(_employee_id uuid, _date date)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.payroll_runs r
    WHERE r.status IN ('finalized', 'published')
      AND _date BETWEEN r.period_start AND r.period_end
  );
$$;

REVOKE ALL ON FUNCTION public.payroll_locked_for(uuid, date) FROM PUBLIC, anon, authenticated;

-- 2. Run lifecycle guard: 0082 body, with the new message at the no-preparer refusal -----------
CREATE OR REPLACE FUNCTION public.guard_payroll_run_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_keys text[];
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'finalized' THEN
      RAISE EXCEPTION 'Cannot delete a finalized payroll run.';
    END IF;
    RETURN OLD;
  END IF;

  -- Published runs are locked by trg_payroll_runs_immutable (0012).
  IF OLD.status = 'published' THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'draft' THEN
    IF NEW.status = 'draft' THEN
      RETURN NEW;
    END IF;
    IF NEW.status <> 'finalized' THEN
      RAISE EXCEPTION 'A draft payroll run can only be finalized.';
    END IF;
    IF v_uid IS NULL THEN
      RAISE EXCEPTION 'Sign in to finalize a payroll run.';
    END IF;
    IF NOT public.has_org_permission('payroll.run') THEN
      RAISE EXCEPTION 'Only HR / Admin can do this.';
    END IF;
    v_keys := ARRAY['status', 'finalized_at', 'prepared_by_user_id', 'confirmed_by_user_id'];
    IF (to_jsonb(NEW) - v_keys) IS DISTINCT FROM (to_jsonb(OLD) - v_keys) THEN
      RAISE EXCEPTION 'Only the status can change when a payroll run is finalized.';
    END IF;
    NEW.prepared_by_user_id := v_uid;
    NEW.confirmed_by_user_id := NULL;
    RETURN NEW;
  END IF;

  -- OLD.status = 'finalized'
  IF NEW.status = 'published' THEN
    IF v_uid IS NULL THEN
      RAISE EXCEPTION 'Sign in to publish a payroll run.';
    END IF;
    IF NOT public.has_org_permission('payroll.publish') THEN
      RAISE EXCEPTION 'Only HR / Admin can publish payroll.';
    END IF;
    IF OLD.prepared_by_user_id IS NULL THEN
      RAISE EXCEPTION 'This payroll run was finalized before the two-person rule. Re-run payroll for this period, then finalize and publish it.';
    END IF;
    IF v_uid = OLD.prepared_by_user_id THEN
      RAISE EXCEPTION 'The person who prepared this payroll run cannot publish it. A different HR or Admin user must confirm.';
    END IF;
    v_keys := ARRAY['status', 'published_at', 'confirmed_by_user_id'];
    IF (to_jsonb(NEW) - v_keys) IS DISTINCT FROM (to_jsonb(OLD) - v_keys) THEN
      RAISE EXCEPTION 'Only the status and publish time can change when a payroll run is published.';
    END IF;
    NEW.confirmed_by_user_id := v_uid;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Cannot modify a finalized payroll run.';
END;
$$;
