-- 0123: Owner Override (CONTEXT.md) for payroll publish.
--
-- 0082 (message text updated in 0087) refuses publish when the publisher is the person who
-- finalized the run (prepared_by_user_id). Small companies sometimes have no second approver, so
-- a designated owner may publish a run they prepared, as an audited exception:
--   * payroll_owners holds the flag, one row per owner. Only a signed-in Admin (the admin role,
--     not HR) can set or clear it, through set_payroll_owner. Each change writes an audit row.
--   * publish_payroll_run_as_owner(run, reason) is the only path. It needs the flag, a reason and
--     payroll.publish. It marks the transaction for that one run and writes a critical audit row
--     in the same transaction, so the publish and its record succeed or fail together.
--   * guard_payroll_run_transition allows self-publish only when the signed-in user is flagged in
--     payroll_owners AND the transaction carries the owner-override mark for this run. Everyone
--     else, and a flagged owner using the plain publish_payroll_run, still gets the maker-checker
--     refusal. The flag is read from the table, never from client input.
-- The guard body is otherwise the 0087 body, copied in full.
-- Re-running this file is a no-op.
--
-- Rollback: re-run the guard function from 0087, then
--   DROP FUNCTION IF EXISTS public.publish_payroll_run_as_owner(uuid, text);
--   DROP FUNCTION IF EXISTS public.set_payroll_owner(uuid, boolean, text);
--   DROP FUNCTION IF EXISTS public.is_payroll_owner(uuid);
--   DROP TABLE IF EXISTS public.payroll_owners;

-- 1. The owner flag ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payroll_owners (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  set_by_user_id uuid NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.payroll_owners ENABLE ROW LEVEL SECURITY;

-- Readable by the people who publish payroll or manage roles. No browser writes: the setter RPC
-- below is the only way in.
DROP POLICY IF EXISTS "payroll owners readable by publishers" ON public.payroll_owners;
CREATE POLICY "payroll owners readable by publishers" ON public.payroll_owners
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.has_org_permission('payroll.publish')
    OR public.has_org_permission('roles.assign')
  );

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.payroll_owners FROM anon, authenticated;
GRANT SELECT ON public.payroll_owners TO authenticated;
GRANT ALL ON public.payroll_owners TO service_role;

CREATE OR REPLACE FUNCTION public.is_payroll_owner(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _user_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.payroll_owners o WHERE o.user_id = _user_id);
$$;

REVOKE ALL ON FUNCTION public.is_payroll_owner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_payroll_owner(uuid) TO authenticated;

-- 2. Setting the flag: Admin only, always audited ----------------------------------
CREATE OR REPLACE FUNCTION public.set_payroll_owner(_user_id uuid, _is_owner boolean, _reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reason text := btrim(coalesce(_reason, ''));
BEGIN
  IF v_uid IS NULL OR NOT public.has_role(v_uid, 'admin') THEN
    RAISE EXCEPTION 'Only an Admin can choose the payroll owner.';
  END IF;
  IF _user_id IS NULL THEN
    RAISE EXCEPTION 'Choose a user.';
  END IF;
  IF length(v_reason) < 5 THEN
    RAISE EXCEPTION 'Give a reason for this change.';
  END IF;

  IF _is_owner THEN
    INSERT INTO public.payroll_owners (user_id, set_by_user_id, reason)
    VALUES (_user_id, v_uid, v_reason)
    ON CONFLICT (user_id) DO UPDATE
      SET set_by_user_id = EXCLUDED.set_by_user_id,
          reason = EXCLUDED.reason,
          created_at = now();
  ELSE
    DELETE FROM public.payroll_owners WHERE user_id = _user_id;
  END IF;

  INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_uid,
    CASE WHEN _is_owner THEN 'payroll_owner_set' ELSE 'payroll_owner_cleared' END,
    'payroll_owners',
    _user_id::text,
    jsonb_build_object('severity', 'critical', 'userId', _user_id, 'reason', v_reason)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_payroll_owner(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_payroll_owner(uuid, boolean, text) TO authenticated;

-- 3. Run lifecycle guard: 0087 body, with the owner exception at the self-publish refusal ----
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
    -- Owner Override: self-publish only for a flagged owner, and only through
    -- publish_payroll_run_as_owner, which marks the transaction for this run.
    IF v_uid = OLD.prepared_by_user_id
       AND NOT (
         public.is_payroll_owner(v_uid)
         AND coalesce(current_setting('app.payroll_owner_override_run', true), '') = OLD.id::text
       ) THEN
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

REVOKE EXECUTE ON FUNCTION public.guard_payroll_run_transition() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_payroll_runs_finalized_guard ON public.payroll_runs;
CREATE TRIGGER trg_payroll_runs_finalized_guard
  BEFORE UPDATE OR DELETE ON public.payroll_runs
  FOR EACH ROW EXECUTE FUNCTION public.guard_payroll_run_transition();

-- 4. Owner Override publish RPC -----------------------------------------------------
CREATE OR REPLACE FUNCTION public.publish_payroll_run_as_owner(_run_id uuid, _reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reason text := btrim(coalesce(_reason, ''));
  v_run public.payroll_runs%ROWTYPE;
  v_other_approvers integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to publish a payroll run.';
  END IF;
  IF NOT public.has_org_permission('payroll.publish') THEN
    RAISE EXCEPTION 'Only HR / Admin can publish payroll.';
  END IF;
  IF NOT public.is_payroll_owner(v_uid) THEN
    RAISE EXCEPTION 'Only the designated payroll owner can publish as owner. Ask an Admin to set the owner, or ask a different HR or Admin user to confirm.';
  END IF;
  IF length(v_reason) < 10 THEN
    RAISE EXCEPTION 'Explain why no second approver can confirm this run (at least 10 characters).';
  END IF;

  SELECT * INTO v_run FROM public.payroll_runs WHERE id = _run_id;
  IF NOT FOUND OR v_run.status <> 'finalized' THEN
    RAISE EXCEPTION 'Finalize the run before publishing it.';
  END IF;
  -- Owner Override is only for a run the owner prepared. Anyone else's run uses publish_payroll_run.
  IF v_run.prepared_by_user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Publishing as owner is only for a run you prepared yourself. Use the normal Publish button.';
  END IF;

  -- Other signed-up users who could confirm instead (recorded, not enforced).
  SELECT count(DISTINCT ur.user_id) INTO v_other_approvers
    FROM public.user_roles ur
    JOIN public.role_permissions rp
      ON rp.role_key = ur.role::text
     AND rp.permission_key = 'payroll.publish'
   WHERE ur.user_id <> v_uid;

  PERFORM set_config('app.payroll_owner_override_run', _run_id::text, true);

  UPDATE public.payroll_runs
     SET status = 'published', published_at = now()
   WHERE id = _run_id AND status = 'finalized';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Finalize the run before publishing it.';
  END IF;

  PERFORM set_config('app.payroll_owner_override_run', '', true);

  INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_uid,
    'payroll_owner_override_publish',
    'payroll_runs',
    _run_id::text,
    jsonb_build_object(
      'severity', 'critical',
      'runId', _run_id,
      'periodStart', v_run.period_start,
      'periodEnd', v_run.period_end,
      'preparedByUserId', v_run.prepared_by_user_id,
      'reason', v_reason,
      'otherApprovers', v_other_approvers
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.publish_payroll_run_as_owner(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_payroll_run_as_owner(uuid, text) TO authenticated;
