-- 0096: reimbursement claims (WP 6.7).
--
-- An employee files a claim with a receipt; an approver decides it through
-- public.transition_reimbursement (one transaction: row lock, compare-and-set on the status, event
-- row); the next payroll run pays it as a non-taxable earning, and finalize_payroll_run marks it paid
-- in the same transaction as the run's status change.
--
-- reimbursement_categories  small lookup (travel, meals, ...), seeded here.
-- reimbursement_claims      one row per claim. The receipt is a stored employee document.
-- reimbursement_events      append-only history, like leave_request_events.
-- payslips.reimbursements / payslips.reimbursement_items
--                           what a payslip pays on top of net salary. gross_pay is untouched, so the
--                           gross used for TDS and statutory deductions never includes a claim.
--
-- Reads: the employee sees their own claims and events; an approver sees the claims of people they can
-- approve for (can('request.approve', employee_id)); HR with payroll.run or reports.hr at org scope
-- sees all. Browser roles hold no INSERT, UPDATE or DELETE: claims are written by server functions with
-- the service role and by the two functions below.

-- ------------------------------------------------------------------ receipt document type
INSERT INTO public.document_types (key, label, requires_expiry, sort_order)
VALUES ('receipt', 'Receipt', false, 95)
ON CONFLICT (key) DO NOTHING;

-- ------------------------------------------------------------------ categories
CREATE TABLE IF NOT EXISTS public.reimbursement_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL,
  label text NOT NULL,
  sort_order integer NOT NULL DEFAULT 100,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reimbursement_categories_key_format CHECK (key ~ '^[a-z][a-z0-9_]*$'),
  CONSTRAINT reimbursement_categories_label_not_blank CHECK (length(btrim(label)) > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS reimbursement_categories_key_unique
  ON public.reimbursement_categories (key);

INSERT INTO public.reimbursement_categories (key, label, sort_order) VALUES
  ('travel', 'Travel', 10),
  ('meals', 'Meals', 20),
  ('internet_phone', 'Internet and phone', 30),
  ('medical', 'Medical', 40),
  ('office_supplies', 'Office supplies', 50),
  ('other', 'Other', 90)
ON CONFLICT (key) DO NOTHING;

-- ------------------------------------------------------------------ claims
CREATE TABLE IF NOT EXISTS public.reimbursement_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  category_id uuid NOT NULL REFERENCES public.reimbursement_categories(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL,
  expense_date date NOT NULL,
  description text NOT NULL,
  receipt_document_id uuid NOT NULL REFERENCES public.employee_documents(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending',
  decided_by uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_comment text,
  forced boolean NOT NULL DEFAULT false,
  payroll_run_id uuid REFERENCES public.payroll_runs(id) ON DELETE RESTRICT,
  payslip_id uuid REFERENCES public.payslips(id) ON DELETE RESTRICT,
  paid_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reimbursement_claims_amount CHECK (amount > 0 AND amount <= 10000000),
  CONSTRAINT reimbursement_claims_description_not_blank CHECK (length(btrim(description)) > 0),
  CONSTRAINT reimbursement_claims_status CHECK (
    status IN ('pending', 'approved', 'rejected', 'withdrawn', 'paid')
  ),
  CONSTRAINT reimbursement_claims_paid_fields CHECK (
    (status = 'paid' AND payroll_run_id IS NOT NULL AND payslip_id IS NOT NULL AND paid_on IS NOT NULL)
    OR (status <> 'paid' AND payroll_run_id IS NULL AND payslip_id IS NULL AND paid_on IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS reimbursement_claims_employee_idx
  ON public.reimbursement_claims (employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS reimbursement_claims_status_idx
  ON public.reimbursement_claims (status, expense_date);
CREATE INDEX IF NOT EXISTS reimbursement_claims_run_idx
  ON public.reimbursement_claims (payroll_run_id) WHERE payroll_run_id IS NOT NULL;

DROP TRIGGER IF EXISTS reimbursement_claims_touch ON public.reimbursement_claims;
CREATE TRIGGER reimbursement_claims_touch
  BEFORE UPDATE ON public.reimbursement_claims
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ------------------------------------------------------------------ events
CREATE TABLE IF NOT EXISTS public.reimbursement_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id uuid NOT NULL REFERENCES public.reimbursement_claims(id) ON DELETE RESTRICT,
  action text NOT NULL,
  actor_employee_id uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  actor_role public.app_role,
  comment text,
  -- clock_timestamp, not now(): steps taken inside one transaction keep their order in the history.
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT reimbursement_events_action CHECK (
    action IN ('submitted', 'approved', 'rejected', 'withdrawn', 'paid')
  )
);
ALTER TABLE public.reimbursement_events
  ALTER COLUMN created_at SET DEFAULT clock_timestamp();
CREATE INDEX IF NOT EXISTS reimbursement_events_claim_idx
  ON public.reimbursement_events (claim_id, created_at);

-- ------------------------------------------------------------------ guards
-- A claim's owner, amount, date, category and receipt never change after filing. A decided claim is
-- final; an approved claim can only become paid, and only with the run and payslip that pay it. A paid
-- claim cannot change at all. These hold for the service role too.
CREATE OR REPLACE FUNCTION public.guard_reimbursement_claim()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('approved', 'paid') THEN
      RAISE EXCEPTION 'An approved or paid reimbursement claim cannot be deleted.';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.employee_id IS DISTINCT FROM OLD.employee_id
     OR NEW.category_id IS DISTINCT FROM OLD.category_id
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.expense_date IS DISTINCT FROM OLD.expense_date
     OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.receipt_document_id IS DISTINCT FROM OLD.receipt_document_id THEN
    RAISE EXCEPTION 'A filed reimbursement claim cannot be edited. Withdraw it and file a new one.';
  END IF;

  IF OLD.status = 'paid' THEN
    RAISE EXCEPTION 'A paid reimbursement claim cannot change.';
  END IF;
  IF OLD.status IN ('rejected', 'withdrawn') THEN
    RAISE EXCEPTION 'This reimbursement claim is already resolved.';
  END IF;
  IF OLD.status = 'approved' AND NEW.status NOT IN ('approved', 'paid') THEN
    RAISE EXCEPTION 'An approved reimbursement claim can only be paid.';
  END IF;
  IF OLD.status = 'pending' AND NEW.status = 'paid' THEN
    RAISE EXCEPTION 'A reimbursement claim must be approved before it is paid.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_reimbursement_claim ON public.reimbursement_claims;
CREATE TRIGGER guard_reimbursement_claim
  BEFORE UPDATE OR DELETE ON public.reimbursement_claims
  FOR EACH ROW EXECUTE FUNCTION public.guard_reimbursement_claim();

-- Filing writes the first history row in the same statement. A row restored from a backup (an old
-- created_at, or any status but pending) is not a filing: its history comes back with the backup.
CREATE OR REPLACE FUNCTION public.log_reimbursement_submitted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status <> 'pending' OR NEW.created_at < now() - interval '5 minutes' THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.reimbursement_events (claim_id, action, actor_employee_id)
  VALUES (NEW.id, 'submitted', NEW.employee_id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS log_reimbursement_submitted ON public.reimbursement_claims;
CREATE TRIGGER log_reimbursement_submitted
  AFTER INSERT ON public.reimbursement_claims
  FOR EACH ROW EXECUTE FUNCTION public.log_reimbursement_submitted();

CREATE OR REPLACE FUNCTION public.guard_reimbursement_event()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'Reimbursement history is append-only.';
END;
$$;

DROP TRIGGER IF EXISTS guard_reimbursement_event ON public.reimbursement_events;
CREATE TRIGGER guard_reimbursement_event
  BEFORE UPDATE OR DELETE ON public.reimbursement_events
  FOR EACH ROW EXECUTE FUNCTION public.guard_reimbursement_event();

REVOKE EXECUTE ON FUNCTION public.guard_reimbursement_claim() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.log_reimbursement_submitted() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_reimbursement_event() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------ payslip earning
ALTER TABLE public.payslips
  ADD COLUMN IF NOT EXISTS reimbursements numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reimbursement_items jsonb NOT NULL DEFAULT '[]'::jsonb;

-- ------------------------------------------------------------------ RLS and grants
ALTER TABLE public.reimbursement_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reimbursement_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reimbursement_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.reimbursement_categories FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.reimbursement_claims FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.reimbursement_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.reimbursement_categories TO authenticated;
GRANT SELECT ON public.reimbursement_claims TO authenticated;
GRANT SELECT ON public.reimbursement_events TO authenticated;
GRANT ALL ON public.reimbursement_categories TO service_role;
GRANT ALL ON public.reimbursement_claims TO service_role;
GRANT ALL ON public.reimbursement_events TO service_role;

DROP POLICY IF EXISTS "reimbursement categories readable by signed-in users" ON public.reimbursement_categories;
CREATE POLICY "reimbursement categories readable by signed-in users" ON public.reimbursement_categories
  FOR SELECT TO authenticated
  USING (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "reimbursement claims readable by owner" ON public.reimbursement_claims;
CREATE POLICY "reimbursement claims readable by owner" ON public.reimbursement_claims
  FOR SELECT TO authenticated
  USING (employee_id = public.current_employee_id());

DROP POLICY IF EXISTS "reimbursement claims readable by approvers" ON public.reimbursement_claims;
CREATE POLICY "reimbursement claims readable by approvers" ON public.reimbursement_claims
  FOR SELECT TO authenticated
  USING (public.can('request.approve', employee_id));

DROP POLICY IF EXISTS "reimbursement claims readable by payroll and HR reports" ON public.reimbursement_claims;
CREATE POLICY "reimbursement claims readable by payroll and HR reports" ON public.reimbursement_claims
  FOR SELECT TO authenticated
  USING (public.has_org_permission('payroll.run') OR public.has_org_permission('reports.hr'));

-- History is visible exactly when its claim is (the subquery runs under the claim policies above).
DROP POLICY IF EXISTS "reimbursement events readable with their claim" ON public.reimbursement_events;
CREATE POLICY "reimbursement events readable with their claim" ON public.reimbursement_events
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.reimbursement_claims c WHERE c.id = claim_id));

-- ------------------------------------------------------------------ decisions
-- approve / reject / withdraw / force_approve / force_reject on a pending claim.
--   * the claimant can only withdraw, and only while the claim is pending;
--   * nobody decides their own claim;
--   * approve and reject need request.approve over the claimant (org, managed team or led team);
--   * force_approve and force_reject are HR step-in and need request.approve at org scope;
--   * a rejection needs a reason.
-- The row is locked first and every change is compare-and-set on the status, so two approvers racing
-- one claim produce exactly one decision.
CREATE OR REPLACE FUNCTION public.transition_reimbursement(_claim_id uuid, _action text, _comment text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_claim public.reimbursement_claims%ROWTYPE;
  v_uid uuid := auth.uid();
  v_actor uuid;
  v_org boolean;
  v_forced boolean;
  v_approving boolean;
  v_new text;
  v_role public.app_role;
  v_rows integer;
BEGIN
  IF _action NOT IN ('approve', 'reject', 'withdraw', 'force_approve', 'force_reject') THEN
    RAISE EXCEPTION 'Unknown action.';
  END IF;
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to act on this claim.';
  END IF;
  v_actor := public.current_employee_id();
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Your account isn''t linked to an employee record.';
  END IF;

  SELECT * INTO v_claim FROM public.reimbursement_claims WHERE id = _claim_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Claim not found.';
  END IF;

  IF _action = 'withdraw' THEN
    IF v_claim.employee_id IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'Claim not found.';
    END IF;
    IF v_claim.status <> 'pending' THEN
      RAISE EXCEPTION 'Only a pending claim can be withdrawn.';
    END IF;
    UPDATE public.reimbursement_claims SET status = 'withdrawn'
    WHERE id = v_claim.id AND status = 'pending';
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
      RAISE EXCEPTION 'Concurrent modification: this claim was already decided or changed by another user.';
    END IF;
    INSERT INTO public.reimbursement_events (claim_id, action, actor_employee_id, comment)
    VALUES (v_claim.id, 'withdrawn', v_actor, NULLIF(btrim(COALESCE(_comment, '')), ''));
    RETURN jsonb_build_object(
      'status', 'withdrawn', 'claim_id', v_claim.id, 'employee_id', v_claim.employee_id,
      'amount', v_claim.amount, 'forced', false);
  END IF;

  v_approving := _action IN ('approve', 'force_approve');
  v_forced := _action IN ('force_approve', 'force_reject');

  IF NOT v_approving AND btrim(COALESCE(_comment, '')) = '' THEN
    RAISE EXCEPTION 'A reason is required to reject a claim.';
  END IF;
  IF v_claim.status <> 'pending' THEN
    RAISE EXCEPTION 'This claim is already resolved.';
  END IF;
  -- The claimant can never decide their own claim.
  IF v_claim.employee_id = v_actor THEN
    RAISE EXCEPTION 'You cannot approve or reject your own claim.';
  END IF;

  v_org := public.has_org_permission('request.approve');
  IF v_forced THEN
    IF NOT v_org THEN
      RAISE EXCEPTION 'Only HR Admins can force-resolve claims.';
    END IF;
  ELSIF NOT v_org AND NOT public.can('request.approve', v_claim.employee_id) THEN
    RAISE EXCEPTION 'You can''t act on this claim.';
  END IF;

  v_role := CASE
    WHEN public.has_role(v_uid, 'hr_admin') THEN 'hr_admin'::public.app_role
    WHEN public.has_role(v_uid, 'manager') THEN 'manager'::public.app_role
    WHEN public.has_role(v_uid, 'team_lead') THEN 'team_lead'::public.app_role
    WHEN v_org THEN 'hr_admin'::public.app_role
    ELSE 'manager'::public.app_role
  END;

  v_new := CASE WHEN v_approving THEN 'approved' ELSE 'rejected' END;
  UPDATE public.reimbursement_claims
  SET status = v_new, decided_by = v_actor, decided_at = now(),
      decision_comment = NULLIF(btrim(COALESCE(_comment, '')), ''), forced = v_forced
  WHERE id = v_claim.id AND status = 'pending';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'Concurrent modification: this claim was already decided or changed by another user.';
  END IF;

  INSERT INTO public.reimbursement_events (claim_id, action, actor_employee_id, actor_role, comment)
  VALUES (v_claim.id, v_new, v_actor, v_role,
          COALESCE(NULLIF(btrim(COALESCE(_comment, '')), ''),
                   CASE WHEN v_forced THEN 'Decided by HR Admin' ELSE NULL END));

  RETURN jsonb_build_object(
    'status', v_new, 'claim_id', v_claim.id, 'employee_id', v_claim.employee_id,
    'amount', v_claim.amount, 'forced', v_forced);
END;
$$;

REVOKE ALL ON FUNCTION public.transition_reimbursement(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_reimbursement(uuid, text, text) TO authenticated, service_role;

-- ------------------------------------------------------------------ finalize pays the claims
-- Same function as 0082, plus: every claim listed on a payslip of this run becomes paid, with the run
-- and payslip that paid it, in the same transaction as the status change. A claim that is no longer
-- approved and unpaid (paid by another run, say) aborts the finalize, so nothing is paid twice;
-- recalculating the run drops it.
CREATE OR REPLACE FUNCTION public.finalize_payroll_run(_run_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_actor uuid;
  v_end date;
  v_slip record;
  v_item jsonb;
  v_sum numeric;
  v_paid_on date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_rows integer;
BEGIN
  IF NOT public.has_org_permission('payroll.run') THEN
    RAISE EXCEPTION 'Only HR / Admin can do this.';
  END IF;
  UPDATE public.payroll_runs
     SET status = 'finalized', finalized_at = now()
   WHERE id = _run_id AND status = 'draft'
   RETURNING period_end INTO v_end;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only a draft run can be finalized.';
  END IF;

  v_actor := public.current_employee_id();

  FOR v_slip IN
    SELECT id, employee_id, reimbursements, reimbursement_items
    FROM public.payslips WHERE payroll_run_id = _run_id
  LOOP
    v_sum := 0;
    FOR v_item IN SELECT * FROM jsonb_array_elements(v_slip.reimbursement_items)
    LOOP
      UPDATE public.reimbursement_claims
         SET status = 'paid', payroll_run_id = _run_id, payslip_id = v_slip.id, paid_on = v_paid_on
       WHERE id = (v_item ->> 'claim_id')::uuid
         AND status = 'approved'
         AND employee_id = v_slip.employee_id
         AND amount = (v_item ->> 'amount')::numeric
         AND expense_date <= v_end;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows = 0 THEN
        RAISE EXCEPTION 'A reimbursement claim in this run is no longer payable. Recalculate the run before finalizing it.';
      END IF;
      v_sum := v_sum + (v_item ->> 'amount')::numeric;

      INSERT INTO public.reimbursement_events (claim_id, action, actor_employee_id, comment)
      VALUES ((v_item ->> 'claim_id')::uuid, 'paid', v_actor, 'Paid in payroll run ' || _run_id::text);
      IF v_uid IS NOT NULL THEN
        INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        VALUES (v_uid, 'reimbursement_paid', 'reimbursement_claims', v_item ->> 'claim_id',
                jsonb_build_object(
                  'employeeId', v_slip.employee_id,
                  'amount', (v_item ->> 'amount')::numeric,
                  'payrollRunId', _run_id,
                  'payslipId', v_slip.id,
                  'paidOn', v_paid_on));
      END IF;
    END LOOP;

    IF v_sum <> COALESCE(v_slip.reimbursements, 0) THEN
      RAISE EXCEPTION 'A payslip''s reimbursements do not match its claims. Recalculate the run before finalizing it.';
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_payroll_run(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_payroll_run(uuid) TO authenticated;
