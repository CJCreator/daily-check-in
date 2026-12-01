-- 0127: Full & Final Settlement finalisation is all-or-nothing (wave 4, item 1).
--
-- Until now the server finalised a settlement in five separate writes: lock the settlement, purge
-- the employee from the draft payroll run, write the Synthesized Separation Payslip, archive the
-- employee, cancel their future leave. A failure part-way left a locked settlement that could not
-- be retried. This migration moves all of it into one database function, so it either all happens
-- or none of it does.
--
--   1. payslips gets the settlement lines of the Synthesized Separation Payslip:
--        leave_encashment, gratuity, notice_recovery, asset_recovery (INR, default 0), and
--        fnf_settlement_id, the settlement the slip belongs to (at most one slip per settlement).
--      Its net_pay equals the settlement's net_settlement: exit-month gross + leave encashment +
--      gratuity, less the recoveries and TDS actually taken.
--   2. finalize_fnf_settlement(settlement, actor, expected figures, payslip, owner override):
--      re-checks the gates, locks the settlement, purges the draft run, writes the payslip,
--      archives the employee, withdraws their pending leave after the Last Working Day and writes
--      the critical audit rows, all in one transaction. Calling it again on a settled settlement
--      returns success and only finishes anything still missing, so a failure can always be retried
--      and nothing is written twice.
--   3. Owner Override (CONTEXT.md) for settlements: the person who prepared a settlement may
--      confirm it only when they are the designated owner in payroll_owners (0123). This replaces
--      the old "only one active HR user" exception, so there is one owner switch for payroll and
--      settlements. guard_fnf_settlement_second_person (0084 body, copied in full) accepts a
--      same-person confirm only inside finalize_fnf_settlement, which marks the transaction for that
--      one settlement, and only for a flagged owner.
--
-- The function takes the actor as an argument because the server calls it with the service role
-- (auth.uid() is NULL there), after checking the signed-in user's permission. So it is executable by
-- service_role only: PUBLIC, anon and authenticated cannot call it.
--
-- Needs 0123 (payroll_owners, is_payroll_owner). Apply in number order.
--
-- Before this runs the server finds no function and keeps the older step-by-step path, ordered so a
-- retry finishes the missing steps. Settlement lines on the payslip need these columns, so before
-- this runs the separation payslip carries the exit-month wages only, as today.
--
-- Re-running this file is a no-op.
--
-- Rollback:
--   re-run guard_fnf_settlement_second_person from 0084, then
--   DROP FUNCTION IF EXISTS public.finalize_fnf_settlement(uuid, uuid, jsonb, jsonb, boolean);
--   DROP INDEX IF EXISTS public.payslips_fnf_settlement_id_key;
--   ALTER TABLE public.payslips
--     DROP COLUMN IF EXISTS fnf_settlement_id, DROP COLUMN IF EXISTS asset_recovery,
--     DROP COLUMN IF EXISTS notice_recovery, DROP COLUMN IF EXISTS gratuity,
--     DROP COLUMN IF EXISTS leave_encashment;

-- 1. Settlement lines on the separation payslip ----------------------------------------
ALTER TABLE public.payslips
  ADD COLUMN IF NOT EXISTS leave_encashment numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gratuity numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS notice_recovery numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS asset_recovery numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fnf_settlement_id uuid REFERENCES public.fnf_settlements (id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX IF NOT EXISTS payslips_fnf_settlement_id_key
  ON public.payslips (fnf_settlement_id)
  WHERE fnf_settlement_id IS NOT NULL;

COMMENT ON COLUMN public.payslips.fnf_settlement_id IS
  'The Full & Final Settlement this Synthesized Separation Payslip belongs to (0127). One slip per settlement.';

-- payslips already has RLS enabled (0004) and table-level grants, so the new columns follow them.

-- 2. Second-person guard: 0084 body, with the Owner Override exception -------------------
CREATE OR REPLACE FUNCTION public.guard_fnf_settlement_second_person()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.prepared_by_user_id := NULL;
    NEW.confirmed_by_user_id := NULL;
    IF NEW.status = 'settled' AND v_uid IS NOT NULL THEN
      RAISE EXCEPTION 'A full and final settlement must be prepared first, then confirmed by a different user.';
    END IF;
    RETURN NEW;
  END IF;

  -- Settled records are locked by check_fnf_settlement_lock (0019). Refuse here too, so the
  -- message is the same whichever trigger runs first.
  IF OLD.status = 'settled' THEN
    RAISE EXCEPTION 'Settled F&F separation records are permanently locked and cannot be modified or deleted.';
  END IF;

  IF NEW.status = 'settled' THEN
    IF v_uid IS NULL THEN
      -- No signed-in user (service role). Still require a recorded preparer and a confirmer.
      IF OLD.prepared_by_user_id IS NULL OR NEW.confirmed_by_user_id IS NULL THEN
        RAISE EXCEPTION 'Confirming a full and final settlement needs a different signed-in HR or Admin user.';
      END IF;
      -- Same person: only the Owner Override, which finalize_fnf_settlement marks for this one
      -- settlement, and only for a user flagged in payroll_owners.
      IF NEW.confirmed_by_user_id = OLD.prepared_by_user_id
         AND NOT (
           public.is_payroll_owner(NEW.confirmed_by_user_id)
           AND coalesce(current_setting('app.fnf_owner_override_settlement', true), '') = OLD.id::text
         ) THEN
        RAISE EXCEPTION 'Confirming a full and final settlement needs a different signed-in HR or Admin user.';
      END IF;
      RETURN NEW;
    END IF;
    IF NOT public.has_org_permission('fnf.settle') THEN
      RAISE EXCEPTION 'Only HR / Admin can settle full and final payments.';
    END IF;
    IF OLD.prepared_by_user_id IS NULL THEN
      RAISE EXCEPTION 'This settlement has no recorded preparer. Prepare it again before confirming.';
    END IF;
    IF v_uid = OLD.prepared_by_user_id THEN
      RAISE EXCEPTION 'The person who prepared this settlement cannot confirm it. A different HR or Admin user must confirm.';
    END IF;
    NEW.confirmed_by_user_id := v_uid;
    RETURN NEW;
  END IF;

  -- Not settling: the confirmer is never recorded yet.
  NEW.confirmed_by_user_id := NULL;

  -- Preparing: a set preparer is stamped from the session. Clearing it (NULL) is allowed, and
  -- the server clears it whenever the figures change so a stale preparation cannot be confirmed.
  IF NEW.prepared_by_user_id IS NOT NULL
     AND NEW.prepared_by_user_id IS DISTINCT FROM OLD.prepared_by_user_id THEN
    IF v_uid IS NOT NULL THEN
      IF NOT public.has_org_permission('fnf.settle') THEN
        RAISE EXCEPTION 'Only HR / Admin can prepare full and final settlements.';
      END IF;
      NEW.prepared_by_user_id := v_uid;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.guard_fnf_settlement_second_person() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_fnf_settlements_second_person ON public.fnf_settlements;
CREATE TRIGGER trg_fnf_settlements_second_person
  BEFORE INSERT OR UPDATE ON public.fnf_settlements
  FOR EACH ROW EXECUTE FUNCTION public.guard_fnf_settlement_second_person();

-- 3. The all-or-nothing finalisation ----------------------------------------------------
--   _expected        the stored settlement figures the server compared with its fresh recompute
--                    ({ "net_settlement": 1234.5, ... }). Any change since then refuses.
--   _payslip         the Synthesized Separation Payslip built by the server, or NULL when the
--                    exit month was already paid in a finalized run. Its net_pay must equal the
--                    settlement's net_settlement.
--   _owner_override  the server's request to use the Owner Override for a same-person confirm.
--                    The flag is re-read from payroll_owners here; the argument alone allows nothing.
CREATE OR REPLACE FUNCTION public.finalize_fnf_settlement(
  _settlement_id uuid,
  _actor_user_id uuid,
  _expected jsonb,
  _payslip jsonb,
  _owner_override boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_s public.fnf_settlements%ROWTYPE;
  v_emp public.employees%ROWTYPE;
  v_already boolean;
  v_settled_at timestamptz;
  v_key text;
  v_pending text;
  v_run_id uuid;
  v_days integer;
  v_did_work boolean := false;
  v_req record;
  v_cancelled jsonb := '[]'::jsonb;
BEGIN
  IF _settlement_id IS NULL THEN
    RAISE EXCEPTION 'Choose a settlement to finalise.';
  END IF;
  IF _actor_user_id IS NULL THEN
    RAISE EXCEPTION 'Sign in to finalize a full and final settlement.';
  END IF;

  SELECT * INTO v_s FROM public.fnf_settlements WHERE id = _settlement_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Could not load this F&F settlement.';
  END IF;

  SELECT * INTO v_emp FROM public.employees WHERE id = v_s.employee_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Could not load employee details.';
  END IF;

  v_already := v_s.status = 'settled';

  IF NOT v_already THEN
    -- The confirmer must hold fnf.settle at org scope (checked here too, the server checked the session).
    IF NOT EXISTS (
      SELECT 1
        FROM public.user_roles ur
        JOIN public.role_permissions rp
          ON rp.role_key = ur.role::text
         AND rp.permission_key = 'fnf.settle'
         AND rp.scope = 'org'
       WHERE ur.user_id = _actor_user_id
    ) THEN
      RAISE EXCEPTION 'Only HR / Admin can settle full and final payments.';
    END IF;

    IF v_s.prepared_by_user_id IS NULL THEN
      RAISE EXCEPTION 'This settlement has no recorded preparer. Prepare it again before confirming.';
    END IF;

    IF v_emp.offboarding_status IN ('alumni', 'settled_and_archived') THEN
      RAISE EXCEPTION 'Cannot finalize settlement: employee is already settled and archived.';
    END IF;
    IF v_emp.offboarding_status IS NOT NULL
       AND v_emp.offboarding_status NOT IN ('settlement_drafted', 'clearance_pending') THEN
      RAISE EXCEPTION 'Cannot finalize settlement from status ''%''. Settlement must be drafted first.', v_emp.offboarding_status;
    END IF;

    SELECT string_agg(checkpoint_name, ', ') INTO v_pending
      FROM public.fnf_clearances
     WHERE settlement_id = v_s.id AND status = 'pending';
    IF v_pending IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot finalize settlement: clearance checkpoints are still pending (%). All checkpoints must be cleared or waived first.', v_pending;
    END IF;

    SELECT string_agg(date::text, ', ' ORDER BY date) INTO v_pending
      FROM public.leave_requests
     WHERE employee_id = v_s.employee_id
       AND date <= v_s.last_working_day
       AND status = 'pending';
    IF v_pending IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot finalize settlement: pending leave request(s) exist on or before Last Working Day (%). Please resolve or withdraw them first.', v_pending;
    END IF;

    -- The figures the server checked must still be the stored ones.
    FOR v_key IN SELECT jsonb_object_keys(coalesce(_expected, '{}'::jsonb)) LOOP
      IF NOT (to_jsonb(v_s) ? v_key) THEN
        RAISE EXCEPTION 'Unknown settlement figure %.', v_key;
      END IF;
      IF round(coalesce((to_jsonb(v_s) ->> v_key)::numeric, 0), 2)
         IS DISTINCT FROM round(coalesce((_expected ->> v_key)::numeric, 0), 2) THEN
        RAISE EXCEPTION 'This settlement changed while it was being finalised. Refresh the page and try again.';
      END IF;
    END LOOP;

    IF _actor_user_id = v_s.prepared_by_user_id THEN
      IF NOT coalesce(_owner_override, false) OR NOT public.is_payroll_owner(_actor_user_id) THEN
        RAISE EXCEPTION 'The person who prepared this settlement cannot confirm it. A different HR or Admin user must confirm.';
      END IF;
      PERFORM set_config('app.fnf_owner_override_settlement', v_s.id::text, true);
    END IF;

    v_settled_at := now();
    UPDATE public.fnf_settlements
       SET status = 'settled',
           settled_at = v_settled_at,
           updated_at = v_settled_at,
           confirmed_by_user_id = _actor_user_id
     WHERE id = v_s.id;

    PERFORM set_config('app.fnf_owner_override_settlement', '', true);

    IF _actor_user_id = v_s.prepared_by_user_id THEN
      INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
      VALUES (
        _actor_user_id,
        'fnf_owner_override_confirm',
        'fnf_settlements',
        v_s.id::text,
        jsonb_build_object(
          'severity', 'critical',
          'settlementId', v_s.id,
          'employeeId', v_s.employee_id,
          'preparedByUserId', v_s.prepared_by_user_id
        )
      );
    END IF;
    v_did_work := true;
  ELSE
    v_settled_at := coalesce(v_s.settled_at, now());
    -- Only an exit still in progress or just archived is finished off. Any other status (for
    -- example an employee rehired since) means this old settlement must not touch them again.
    IF v_emp.offboarding_status IS NULL
       OR v_emp.offboarding_status NOT IN
          ('settlement_drafted', 'clearance_pending', 'alumni', 'settled_and_archived') THEN
      RETURN jsonb_build_object(
        'settled_at', v_settled_at,
        'already_settled', true,
        'completed_now', false,
        'cancelled', '[]'::jsonb
      );
    END IF;
  END IF;

  -- From here every step is safe to repeat, so a retry on a settled settlement finishes what is missing.

  -- Purge the employee's regular slips and blockers from draft runs covering the Last Working Day.
  DELETE FROM public.payslips p
   USING public.payroll_runs r
   WHERE p.payroll_run_id = r.id
     AND r.status = 'draft'
     AND r.period_start <= v_s.last_working_day
     AND r.period_end >= v_s.last_working_day
     AND p.employee_id = v_s.employee_id
     AND p.disbursement_channel IS DISTINCT FROM 'off_cycle_settlement';
  DELETE FROM public.payroll_run_overrides o
   USING public.payroll_runs r
   WHERE o.payroll_run_id = r.id
     AND r.status = 'draft'
     AND r.period_start <= v_s.last_working_day
     AND r.period_end >= v_s.last_working_day
     AND o.employee_id = v_s.employee_id;

  -- The Synthesized Separation Payslip, once per settlement.
  IF _payslip IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.payslips WHERE fnf_settlement_id = v_s.id)
     AND NOT EXISTS (
       SELECT 1 FROM public.payslips
        WHERE employee_id = v_s.employee_id
          AND disbursement_channel = 'off_cycle_settlement'
          AND period_start = (_payslip ->> 'period_start')::date
     ) THEN
    IF round(coalesce((_payslip ->> 'net_pay')::numeric, -1), 2)
       IS DISTINCT FROM round(coalesce(v_s.net_settlement, 0), 2) THEN
      RAISE EXCEPTION 'The separation payslip net pay does not match the settlement net. Re-draft the settlement before finalizing.';
    END IF;

    SELECT r.id INTO v_run_id
      FROM public.payroll_runs r
     WHERE r.status = 'draft'
       AND r.period_start <= v_s.last_working_day
       AND r.period_end >= v_s.last_working_day
     ORDER BY r.period_start, r.id
     LIMIT 1;

    INSERT INTO public.payslips (
      payroll_run_id, employee_id, employee_name, period_start, period_end,
      present_days, paid_holidays, week_offs, on_duty_wfh_days, comp_off_days,
      casual_leave_days, late_arrivals, loss_of_pay_days, payable_days,
      base_salary, gross_pay, basic_wage, hra, special_allowance,
      deduction_pf, deduction_esi, deduction_pt, deduction_tds, deduction_other,
      total_deductions, deductions, net_pay,
      leave_encashment, gratuity, notice_recovery, asset_recovery,
      pan, uan, esi_number, disbursement_channel, fnf_settlement_id, created_at
    )
    SELECT
      v_run_id, v_s.employee_id, coalesce(p.employee_name, v_emp.name, ''), p.period_start, p.period_end,
      coalesce(p.present_days, 0), coalesce(p.paid_holidays, 0), coalesce(p.week_offs, 0),
      coalesce(p.on_duty_wfh_days, 0), coalesce(p.comp_off_days, 0),
      coalesce(p.casual_leave_days, 0), coalesce(p.late_arrivals, 0), coalesce(p.loss_of_pay_days, 0),
      coalesce(p.payable_days, 0),
      coalesce(p.base_salary, 0), coalesce(p.gross_pay, 0), coalesce(p.basic_wage, 0), p.hra, p.special_allowance,
      coalesce(p.deduction_pf, 0), coalesce(p.deduction_esi, 0), coalesce(p.deduction_pt, 0),
      coalesce(p.deduction_tds, 0), coalesce(p.deduction_other, 0),
      coalesce(p.total_deductions, 0), coalesce(p.deductions, 0), p.net_pay,
      coalesce(p.leave_encashment, 0), coalesce(p.gratuity, 0),
      coalesce(p.notice_recovery, 0), coalesce(p.asset_recovery, 0),
      v_emp.pan, v_emp.uan, v_emp.esi_number, 'off_cycle_settlement', v_s.id, v_settled_at
    FROM jsonb_populate_record(NULL::public.payslips, _payslip) p;
    v_did_work := true;
  END IF;

  -- Archive the employee and open the alumni window.
  IF v_emp.offboarding_status IS DISTINCT FROM 'alumni'
     AND v_emp.offboarding_status IS DISTINCT FROM 'settled_and_archived' THEN
    SELECT greatest(1, floor(coalesce(alumni_portal_days, 90)))::integer INTO v_days
      FROM public.fnf_settings WHERE id = 1;
    v_days := coalesce(v_days, 90);
    UPDATE public.employees
       SET offboarding_status = 'alumni',
           alumni_access_until = v_settled_at + make_interval(days => v_days),
           active = false,
           exit_date = v_s.last_working_day
     WHERE id = v_s.employee_id;
    v_did_work := true;
  END IF;

  -- Withdraw pending leave after the Last Working Day.
  FOR v_req IN
    SELECT id, employee_id, date
      FROM public.leave_requests
     WHERE employee_id = v_s.employee_id
       AND date > v_s.last_working_day
       AND status = 'pending'
     ORDER BY date
     FOR UPDATE
  LOOP
    INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_employee_id, comment)
    VALUES (v_req.id, NULL, 'withdrawn', v_s.employee_id, 'Auto-withdrawn upon Full & Final settlement');
    UPDATE public.leave_requests
       SET status = 'withdrawn', visible_status = 'withdrawn'
     WHERE id = v_req.id;
    DELETE FROM public.attendance_entries WHERE leave_request_id = v_req.id;
    v_cancelled := v_cancelled || jsonb_build_array(
      jsonb_build_object('id', v_req.id, 'employee_id', v_req.employee_id, 'date', v_req.date)
    );
    v_did_work := true;
  END LOOP;

  IF NOT v_already THEN
    INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
    VALUES (
      _actor_user_id,
      'finalize_fnf_settlement',
      'fnf_settlements',
      v_s.id::text,
      jsonb_build_object(
        'severity', 'critical',
        'settlementId', v_s.id,
        'employeeId', v_s.employee_id,
        'settledAt', v_settled_at,
        'netSettlement', v_s.net_settlement,
        'atomic', true
      )
    );
  ELSIF v_did_work THEN
    INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
    VALUES (
      _actor_user_id,
      'fnf_settlement_completed',
      'fnf_settlements',
      v_s.id::text,
      jsonb_build_object(
        'severity', 'critical',
        'settlementId', v_s.id,
        'employeeId', v_s.employee_id,
        'settledAt', v_settled_at
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'settled_at', v_settled_at,
    'already_settled', v_already,
    'completed_now', v_did_work,
    'cancelled', v_cancelled
  );
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_fnf_settlement(uuid, uuid, jsonb, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_fnf_settlement(uuid, uuid, jsonb, jsonb, boolean) TO service_role;
