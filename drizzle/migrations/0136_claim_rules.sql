-- 0136: claim rules (wave 6, item 1).
--
-- reimbursement_categories.cap_amount   per-claim cap in INR; NULL = no cap. A claim above it is refused.
-- reimbursement_categories.taxable      approved amounts in this category are taxable pay (TDS applies).
--                                       Every category starts non-taxable, so nothing changes until HR
--                                       turns the flag on.
-- reimbursement_claims.bill_number / vendor_gstin
--                                       optional, from the receipt.
-- reimbursement_claims.taxable          copied from the category when the claim is filed, so a later
--                                       change to the category never changes a filed claim.
-- reimbursement_claims.needs_second_approval / first_approved_by / first_approved_at
--                                       a claim above reimbursement_settings.second_approval_above needs
--                                       one extra approval by a different approver. The claim stays
--                                       'pending' after the first approval; the five statuses do not
--                                       change, so payroll and finalize_payroll_run are untouched.
-- reimbursement_settings                one row: the extra-approval amount. NULL = off.
--
-- Code shipped with this migration also runs before it: it reads the new columns only when they
-- exist, and refuses to save claim rules, bill numbers or GSTINs until this has been applied.
-- Browser roles keep table-level SELECT on the reimbursement tables (0096), so the new columns are
-- readable under the existing row-level policies; all writes stay with the service role and the
-- SECURITY DEFINER functions below.

-- ------------------------------------------------------------------ categories
ALTER TABLE public.reimbursement_categories
  ADD COLUMN IF NOT EXISTS cap_amount numeric(12,2),
  ADD COLUMN IF NOT EXISTS taxable boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'reimbursement_categories_cap_amount'
  ) THEN
    ALTER TABLE public.reimbursement_categories
      ADD CONSTRAINT reimbursement_categories_cap_amount
      CHECK (cap_amount IS NULL OR (cap_amount > 0 AND cap_amount <= 10000000));
  END IF;
END $$;

-- ------------------------------------------------------------------ claims
ALTER TABLE public.reimbursement_claims
  ADD COLUMN IF NOT EXISTS bill_number text,
  ADD COLUMN IF NOT EXISTS vendor_gstin text,
  ADD COLUMN IF NOT EXISTS taxable boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS needs_second_approval boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS first_approved_by uuid REFERENCES public.employees(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS first_approved_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reimbursement_claims_bill_number') THEN
    ALTER TABLE public.reimbursement_claims
      ADD CONSTRAINT reimbursement_claims_bill_number
      CHECK (bill_number IS NULL OR (length(btrim(bill_number)) BETWEEN 1 AND 60));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reimbursement_claims_vendor_gstin') THEN
    ALTER TABLE public.reimbursement_claims
      ADD CONSTRAINT reimbursement_claims_vendor_gstin
      CHECK (vendor_gstin IS NULL OR vendor_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reimbursement_claims_first_approval') THEN
    ALTER TABLE public.reimbursement_claims
      ADD CONSTRAINT reimbursement_claims_first_approval
      CHECK (
        (first_approved_by IS NULL AND first_approved_at IS NULL)
        OR (needs_second_approval AND first_approved_by IS NOT NULL AND first_approved_at IS NOT NULL)
      );
  END IF;
END $$;

-- Possible Duplicate Claim lookups: same employee and bill number.
CREATE INDEX IF NOT EXISTS reimbursement_claims_bill_idx
  ON public.reimbursement_claims (employee_id, lower(btrim(bill_number)))
  WHERE bill_number IS NOT NULL;

-- ------------------------------------------------------------------ settings
CREATE TABLE IF NOT EXISTS public.reimbursement_settings (
  id boolean PRIMARY KEY DEFAULT true,
  second_approval_above numeric(12,2),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reimbursement_settings_single_row CHECK (id),
  CONSTRAINT reimbursement_settings_second_approval_above CHECK (
    second_approval_above IS NULL OR (second_approval_above > 0 AND second_approval_above <= 10000000)
  )
);
INSERT INTO public.reimbursement_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.reimbursement_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reimbursement_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.reimbursement_settings TO authenticated;
GRANT ALL ON public.reimbursement_settings TO service_role;

DROP POLICY IF EXISTS "reimbursement settings readable by signed-in users" ON public.reimbursement_settings;
CREATE POLICY "reimbursement settings readable by signed-in users" ON public.reimbursement_settings
  FOR SELECT TO authenticated
  USING (auth.uid() IS NOT NULL);

-- ------------------------------------------------------------------ events: the first of two approvals
ALTER TABLE public.reimbursement_events DROP CONSTRAINT IF EXISTS reimbursement_events_action;
ALTER TABLE public.reimbursement_events
  ADD CONSTRAINT reimbursement_events_action CHECK (
    action IN ('submitted', 'first_approved', 'approved', 'rejected', 'withdrawn', 'paid')
  );

-- ------------------------------------------------------------------ rules applied at filing
-- Copies the category's taxable flag, sets whether the claim needs a second approval and refuses a
-- claim above the category's cap. The database decides these, not the caller. A row restored from a
-- backup (an old created_at, or any status but pending) keeps what it had, so a cap lowered later
-- never blocks a restore.
CREATE OR REPLACE FUNCTION public.apply_reimbursement_claim_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cap numeric;
  v_taxable boolean;
  v_label text;
  v_threshold numeric;
BEGIN
  IF NEW.status <> 'pending' OR NEW.created_at < now() - interval '5 minutes' THEN
    RETURN NEW;
  END IF;

  SELECT cap_amount, taxable, label INTO v_cap, v_taxable, v_label
  FROM public.reimbursement_categories WHERE id = NEW.category_id;
  IF v_cap IS NOT NULL AND NEW.amount > v_cap THEN
    RAISE EXCEPTION '% claims are capped at ₹% per claim.', v_label, to_char(v_cap, 'FM99,99,99,990.00')
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT second_approval_above INTO v_threshold FROM public.reimbursement_settings WHERE id;

  NEW.taxable := COALESCE(v_taxable, false);
  NEW.needs_second_approval := v_threshold IS NOT NULL AND NEW.amount > v_threshold;
  NEW.first_approved_by := NULL;
  NEW.first_approved_at := NULL;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS apply_reimbursement_claim_rules ON public.reimbursement_claims;
CREATE TRIGGER apply_reimbursement_claim_rules
  BEFORE INSERT ON public.reimbursement_claims
  FOR EACH ROW EXECUTE FUNCTION public.apply_reimbursement_claim_rules();

REVOKE EXECUTE ON FUNCTION public.apply_reimbursement_claim_rules() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------ guards
-- Same as 0096, plus: the bill number, GSTIN, taxable flag and extra-approval flag never change after
-- filing; the first approval is set once, only while the claim is pending, and never cleared.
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
     OR NEW.receipt_document_id IS DISTINCT FROM OLD.receipt_document_id
     OR NEW.bill_number IS DISTINCT FROM OLD.bill_number
     OR NEW.vendor_gstin IS DISTINCT FROM OLD.vendor_gstin
     OR NEW.taxable IS DISTINCT FROM OLD.taxable
     OR NEW.needs_second_approval IS DISTINCT FROM OLD.needs_second_approval THEN
    RAISE EXCEPTION 'A filed reimbursement claim cannot be edited. Withdraw it and file a new one.';
  END IF;

  IF OLD.first_approved_by IS NOT NULL
     AND (NEW.first_approved_by IS DISTINCT FROM OLD.first_approved_by
          OR NEW.first_approved_at IS DISTINCT FROM OLD.first_approved_at) THEN
    RAISE EXCEPTION 'The first approval of a claim cannot change.';
  END IF;
  IF OLD.first_approved_by IS NULL AND NEW.first_approved_by IS NOT NULL
     AND (OLD.status <> 'pending' OR NEW.status <> 'pending') THEN
    RAISE EXCEPTION 'A first approval can only be recorded on a pending claim.';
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
  IF OLD.status = 'pending' AND NEW.status = 'approved'
     AND OLD.needs_second_approval AND OLD.first_approved_by IS NULL THEN
    RAISE EXCEPTION 'This claim needs two approvals.';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.guard_reimbursement_claim() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------ decisions
-- Same as 0096, plus the extra approval: approving a claim that needs two approvals and has none yet
-- records the first approval and leaves the claim pending ('awaiting_second_approval' in the result).
-- The second approval must come from a different approver. A rejection at either step is final.
-- HR step-in (force_approve) follows the same two-step rule; it does not skip the extra approval.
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

  IF v_approving AND v_claim.needs_second_approval THEN
    IF v_claim.first_approved_by IS NULL THEN
      UPDATE public.reimbursement_claims
      SET first_approved_by = v_actor, first_approved_at = now()
      WHERE id = v_claim.id AND status = 'pending' AND first_approved_by IS NULL;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows = 0 THEN
        RAISE EXCEPTION 'Concurrent modification: this claim was already decided or changed by another user.';
      END IF;
      INSERT INTO public.reimbursement_events (claim_id, action, actor_employee_id, actor_role, comment)
      VALUES (v_claim.id, 'first_approved', v_actor, v_role,
              COALESCE(NULLIF(btrim(COALESCE(_comment, '')), ''),
                       CASE WHEN v_forced THEN 'First approval by HR Admin' ELSE NULL END));
      RETURN jsonb_build_object(
        'status', 'pending', 'awaiting_second_approval', true, 'claim_id', v_claim.id,
        'employee_id', v_claim.employee_id, 'amount', v_claim.amount, 'forced', v_forced);
    END IF;
    IF v_claim.first_approved_by = v_actor THEN
      RAISE EXCEPTION 'You gave the first approval. A different approver must give the second.';
    END IF;
  END IF;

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
    'status', v_new, 'awaiting_second_approval', false, 'claim_id', v_claim.id,
    'employee_id', v_claim.employee_id, 'amount', v_claim.amount, 'forced', v_forced);
END;
$$;

REVOKE ALL ON FUNCTION public.transition_reimbursement(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_reimbursement(uuid, text, text) TO authenticated, service_role;
