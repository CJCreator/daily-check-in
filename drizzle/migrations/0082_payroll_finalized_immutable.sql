-- 0082: payroll finalized immutability and second-person publish (spec 5.4, D11; WP 4.6).
--
-- Finalized runs are locked in the database, not only published ones (0012 covers published).
-- Two transitions stay open:
--   draft -> finalized      records prepared_by_user_id = auth.uid()
--   finalized -> published  records confirmed_by_user_id = auth.uid(); the confirmer must hold
--                           payroll.publish and must differ from prepared_by_user_id.
-- The ids come from the session, never from the client. Both transitions go through the RPCs
-- below, which the signed-in user calls, so auth.uid() is the real person. The service role has
-- no auth.uid() and is refused.

ALTER TABLE public.payroll_runs
  ADD COLUMN IF NOT EXISTS prepared_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS confirmed_by_user_id uuid;

-- Admin confirms publish (spec 4.3). Seeded here because 0068 did not grant it.
INSERT INTO public.role_permissions (role_key, permission_key, scope)
VALUES ('admin', 'payroll.publish', 'org')
ON CONFLICT (role_key, permission_key) DO NOTHING;

-- 1. Run lifecycle guard ----------------------------------------------------------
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
      RAISE EXCEPTION 'This run has no recorded preparer. Finalize it again before publishing.';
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

DROP TRIGGER IF EXISTS trg_payroll_runs_finalized_guard ON public.payroll_runs;
CREATE TRIGGER trg_payroll_runs_finalized_guard
  BEFORE UPDATE OR DELETE ON public.payroll_runs
  FOR EACH ROW EXECUTE FUNCTION public.guard_payroll_run_transition();

-- 2. Payslip guard ----------------------------------------------------------------
-- Publish stores each payslip's PDF path while the run is still finalized (0012 allowed the
-- same step for published runs). That is the only change allowed to a finalized payslip. It
-- is allowed again on a retry, when the path is already set, because the path is deterministic.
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
    SELECT status INTO v_old_status FROM public.payroll_runs WHERE id = OLD.payroll_run_id;
    IF v_old_status = 'finalized' THEN
      RAISE EXCEPTION 'Cannot delete payslips of a finalized payroll run.';
    END IF;
    RETURN OLD;
  END IF;

  SELECT status INTO v_new_status FROM public.payroll_runs WHERE id = NEW.payroll_run_id;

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

  SELECT status INTO v_old_status FROM public.payroll_runs WHERE id = OLD.payroll_run_id;
  IF v_old_status = 'finalized' THEN
    IF NEW.pdf_url IS NOT NULL
       AND (to_jsonb(NEW) - 'pdf_url') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'pdf_url') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Cannot modify payslips of a finalized payroll run.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payslips_finalized_guard ON public.payslips;
CREATE TRIGGER trg_payslips_finalized_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.payslips
  FOR EACH ROW EXECUTE FUNCTION public.guard_payslip_finalized();

-- 3. Run overrides (blocker resolutions) are locked with the run ------------------
CREATE OR REPLACE FUNCTION public.guard_payroll_override_finalized()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT status INTO v_status FROM public.payroll_runs WHERE id = OLD.payroll_run_id;
  ELSE
    SELECT status INTO v_status FROM public.payroll_runs WHERE id = NEW.payroll_run_id;
  END IF;
  IF v_status IN ('finalized', 'published') THEN
    RAISE EXCEPTION 'Cannot change blocker overrides of a finalized payroll run.';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payroll_run_overrides_finalized_guard ON public.payroll_run_overrides;
CREATE TRIGGER trg_payroll_run_overrides_finalized_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.payroll_run_overrides
  FOR EACH ROW EXECUTE FUNCTION public.guard_payroll_override_finalized();

-- 4. Transition RPCs, the only browser path to these status changes -------------
CREATE OR REPLACE FUNCTION public.finalize_payroll_run(_run_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.has_org_permission('payroll.run') THEN
    RAISE EXCEPTION 'Only HR / Admin can do this.';
  END IF;
  UPDATE public.payroll_runs
     SET status = 'finalized', finalized_at = now()
   WHERE id = _run_id AND status = 'draft';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only a draft run can be finalized.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.publish_payroll_run(_run_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.has_org_permission('payroll.publish') THEN
    RAISE EXCEPTION 'Only HR / Admin can publish payroll.';
  END IF;
  UPDATE public.payroll_runs
     SET status = 'published', published_at = now()
   WHERE id = _run_id AND status = 'finalized';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Finalize the run before publishing it.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_payroll_run(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.publish_payroll_run(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_payroll_run(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.publish_payroll_run(uuid) TO authenticated;
