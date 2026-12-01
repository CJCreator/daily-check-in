-- 0142: Anonymisation also clears the identity copies kept outside public.employees.
--
-- 0137's pii_anonymise_employee cleared public.employees but left copies of the person's identity in:
--   * payslips.employee_name, pan, uan, esi_number (snapshotted on every payslip, including the
--     Synthesized Separation Payslip that 0127 copies them into), and payslips.pdf_url, which
--     points at a stored payslip PDF that carries the same identifiers;
--   * fnf_settlements.nominee_name and nominee_relationship (0129) and exit_reason;
--   * employee_previous_employer_income.employer_name (0126).
--
-- 1. pii_payslip_files_to_remove(employee)  The stored payslip PDFs (payslips bucket) the server
--    deletes BEFORE calling the anonymise function, next to pii_documents_to_remove. Same
--    "listed only while due" rule. Service role only.
-- 2. pii_anonymise_exempt(...)  True only inside pii_anonymise_employee for that one person: the
--    transaction is marked for the employee (app.pii_anonymise_employee), the person already has a
--    row in pii_anonymised_employees, and the update changes nothing but the listed identity
--    columns. Every lock trigger below returns early only in that case; every other update still
--    meets the same refusal as before. Amounts, days, tax and attendance figures can never change
--    through this exemption because they are not in the listed columns.
-- 3. Lock triggers, each its latest body with the one early-return line added at the top:
--      prevent_published_payslip_mutation  (0012)  published payslips
--      guard_payslip_finalized             (0108)  finalized runs and separation payslips
--      check_fnf_settlement_lock           (0102)  settled F&F records
--      guard_fnf_settlement_second_person  (0127)  settled F&F records
-- 4. pii_anonymise_employee: the 0137 body, plus: records the anonymisation row before the extra
--    clean-up (the exemption needs it), then blanks the copies above. Rows are kept; only the
--    identity text is replaced (employee_name gets the same placeholder as employees.name,
--    because it is NOT NULL) or cleared. The audit row and the return value carry the new counts.
--    Columns from 0126 and 0129 are only touched when those migrations are applied.
--
-- APPLY BEFORE deploying the app change that calls pii_payslip_files_to_remove: until this runs,
-- the server refuses to anonymise anyone ("needs the latest database update") and deletes nothing.
--
-- Rollback: re-run pii_anonymise_employee from 0137 and the four trigger functions from the
-- migrations named above, then
--   DROP FUNCTION IF EXISTS public.pii_anonymise_exempt(uuid, jsonb, jsonb, text[]);
--   DROP FUNCTION IF EXISTS public.pii_payslip_files_to_remove(uuid);

-- 1. Stored payslip PDFs to delete first --------------------------------------
CREATE OR REPLACE FUNCTION public.pii_payslip_files_to_remove(_employee_id uuid)
RETURNS TABLE (payslip_id uuid, storage_path text)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT p.id, p.pdf_url
  FROM public.payslips p
  WHERE p.employee_id = _employee_id
    AND p.pdf_url IS NOT NULL
    AND p.pdf_url <> ''
    AND EXISTS (SELECT 1 FROM public.pii_retention_candidates() c WHERE c.employee_id = _employee_id);
$$;
REVOKE EXECUTE ON FUNCTION public.pii_payslip_files_to_remove(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pii_payslip_files_to_remove(uuid) TO service_role;

-- 2. The narrow exemption --------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pii_anonymise_exempt(
  _employee_id uuid, _old jsonb, _new jsonb, _keys text[]
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _employee_id IS NOT NULL
     AND coalesce(current_setting('app.pii_anonymise_employee', true), '') = _employee_id::text
     AND EXISTS (SELECT 1 FROM public.pii_anonymised_employees a WHERE a.employee_id = _employee_id)
     AND (_new - _keys) IS NOT DISTINCT FROM (_old - _keys);
$$;
-- Trigger functions run as the caller, so every role that can write these tables needs EXECUTE.
-- It only answers true/false.
REVOKE ALL ON FUNCTION public.pii_anonymise_exempt(uuid, jsonb, jsonb, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pii_anonymise_exempt(uuid, jsonb, jsonb, text[]) TO authenticated, service_role;

-- 3. Lock triggers ------------------------------------------------------------------
-- prevent_published_payslip_mutation (0012)
CREATE OR REPLACE FUNCTION public.prevent_published_payslip_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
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
        -- allow updating pdf_url during finalization/publication step
        NULL;
      ELSE
        RAISE EXCEPTION 'Cannot modify payslips belonging to a published payroll run.';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$;

-- guard_payslip_finalized (0108)
CREATE OR REPLACE FUNCTION public.guard_payslip_finalized()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_old_status text;
  v_new_status text;
BEGIN
  -- 0142: anonymisation may blank identity columns only (see pii_anonymise_exempt).
  IF TG_OP = 'UPDATE' THEN
    IF public.pii_anonymise_exempt(OLD.employee_id, to_jsonb(OLD), to_jsonb(NEW), ARRAY['employee_name', 'pan', 'uan', 'esi_number', 'pdf_url', 'updated_at']) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.disbursement_channel = 'off_cycle_settlement' THEN
      RAISE EXCEPTION 'Cannot delete an off-cycle settlement separation payslip.';
    END IF;
    IF OLD.payroll_run_id IS NOT NULL THEN
      SELECT status INTO v_old_status FROM public.payroll_runs WHERE id = OLD.payroll_run_id;
      IF v_old_status = 'finalized' THEN
        RAISE EXCEPTION 'Cannot delete payslips of a finalized payroll run.';
      END IF;
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.payroll_run_id IS NOT NULL THEN
    SELECT status INTO v_new_status FROM public.payroll_runs WHERE id = NEW.payroll_run_id;
  END IF;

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

  IF OLD.disbursement_channel = 'off_cycle_settlement' THEN
    IF NEW.pdf_url IS NOT NULL
       AND (to_jsonb(NEW) - 'pdf_url') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'pdf_url') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Cannot modify an off-cycle settlement separation payslip.';
  END IF;

  IF OLD.payroll_run_id IS NOT NULL THEN
    SELECT status INTO v_old_status FROM public.payroll_runs WHERE id = OLD.payroll_run_id;
    IF v_old_status = 'finalized' THEN
      IF NEW.pdf_url IS NOT NULL
         AND (to_jsonb(NEW) - 'pdf_url') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'pdf_url') THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'Cannot modify payslips of a finalized payroll run.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- check_fnf_settlement_lock (0102)
CREATE OR REPLACE FUNCTION public.check_fnf_settlement_lock()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- 0142: anonymisation may blank identity columns only (see pii_anonymise_exempt).
  IF TG_OP = 'UPDATE' THEN
    IF public.pii_anonymise_exempt(OLD.employee_id, to_jsonb(OLD), to_jsonb(NEW), ARRAY['nominee_name', 'nominee_relationship', 'exit_reason', 'updated_at']) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF OLD.status = 'settled' THEN
    RAISE EXCEPTION 'Settled F&F separation records are permanently locked and cannot be modified or deleted.';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

-- guard_fnf_settlement_second_person (0127)
CREATE OR REPLACE FUNCTION public.guard_fnf_settlement_second_person()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  -- 0142: anonymisation may blank identity columns only (see pii_anonymise_exempt).
  IF TG_OP = 'UPDATE' THEN
    IF public.pii_anonymise_exempt(OLD.employee_id, to_jsonb(OLD), to_jsonb(NEW), ARRAY['nominee_name', 'nominee_relationship', 'exit_reason', 'updated_at']) THEN
      RETURN NEW;
    END IF;
  END IF;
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

REVOKE EXECUTE ON FUNCTION public.prevent_published_payslip_mutation() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_payslip_finalized() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.check_fnf_settlement_lock() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_fnf_settlement_second_person() FROM PUBLIC, anon, authenticated;

-- 4. Anonymise one person (0137 body plus the extra clean-up) ------------------------
CREATE OR REPLACE FUNCTION public.pii_anonymise_employee(_employee_id uuid, _actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_candidate record;
  v_years integer := public.pii_retention_years();
  v_docs integer := 0;
  v_letters integer := 0;
  v_bank integer := 0;
  v_payslips integer := 0;
  v_settlements integer := 0;
  v_prev_employers integer := 0;
  v_placeholder text;
  v_summary jsonb;
BEGIN
  IF _actor IS NULL THEN
    RAISE EXCEPTION 'Anonymisation needs the signed-in HR person who confirmed it.';
  END IF;

  -- Lock the employee row so two confirmations cannot run side by side.
  PERFORM 1 FROM public.employees e WHERE e.id = _employee_id FOR UPDATE;

  SELECT * INTO v_candidate
  FROM public.pii_retention_candidates() c
  WHERE c.employee_id = _employee_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This person is not due for anonymisation: they are still employed, inside the retention period, or already anonymised.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT 'Former employee ' || COALESCE(e.employee_code, left(e.id::text, 8)) INTO v_placeholder
  FROM public.employees e WHERE e.id = _employee_id;

  UPDATE public.employees e SET
    name = v_placeholder,
    email = 'former-' || e.id::text || '@anonymised.invalid',
    pan = NULL,
    uan = NULL,
    esi_number = NULL,
    dob = NULL,
    phone_number = NULL,
    current_address = NULL,
    permanent_address = NULL,
    bank_name = NULL,
    bank_account_number = NULL,
    bank_ifsc = NULL,
    bank_account_holder_name = NULL,
    emergency_contact_name = NULL,
    emergency_contact_phone = NULL,
    exit_reason = NULL
  WHERE e.id = _employee_id;

  -- bank_detail_changes arrives in 0120, which may not be applied yet.
  IF to_regclass('public.bank_detail_changes') IS NOT NULL THEN
    EXECUTE 'DELETE FROM public.bank_detail_changes WHERE employee_id = $1' USING _employee_id;
    GET DIAGNOSTICS v_bank = ROW_COUNT;
  END IF;

  UPDATE public.issued_letters l SET variables = '{}'::jsonb
  WHERE l.employee_id = _employee_id AND l.variables <> '{}'::jsonb;
  GET DIAGNOSTICS v_letters = ROW_COUNT;

  DELETE FROM public.employee_documents doc
  WHERE doc.employee_id = _employee_id
    AND NOT EXISTS (SELECT 1 FROM public.reimbursement_claims rc WHERE rc.receipt_document_id = doc.id);
  GET DIAGNOSTICS v_docs = ROW_COUNT;

  -- Record the anonymisation now: the lock-trigger exemption below requires this row.
  INSERT INTO public.pii_anonymised_employees
    (employee_id, anonymised_by, retention_years, exit_date, summary)
  VALUES (_employee_id, _actor, v_years, v_candidate.exit_date, jsonb_build_object(
    'documentsRemoved', v_docs,
    'receiptsKept', v_candidate.receipts_kept,
    'lettersCleared', v_letters,
    'bankChangesRemoved', v_bank
  ));

  -- Mark this transaction for this one person (pii_anonymise_exempt), then blank the copies.
  PERFORM set_config('app.pii_anonymise_employee', _employee_id::text, true);

  -- Payslips: identity text only. Every amount, day count and tax figure stays as it is. The
  -- stored PDFs were deleted by the server before this call (pii_payslip_files_to_remove).
  UPDATE public.payslips p SET
    employee_name = v_placeholder,
    pan = NULL,
    uan = NULL,
    esi_number = NULL,
    pdf_url = NULL
  WHERE p.employee_id = _employee_id
    AND (p.employee_name IS DISTINCT FROM v_placeholder
         OR p.pan IS NOT NULL OR p.uan IS NOT NULL OR p.esi_number IS NOT NULL
         OR p.pdf_url IS NOT NULL);
  GET DIAGNOSTICS v_payslips = ROW_COUNT;

  -- F&F settlements: nominee (0129, may not be applied yet) and the free-text exit reason.
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'fnf_settlements' AND column_name = 'nominee_name'
  ) THEN
    EXECUTE 'UPDATE public.fnf_settlements s
                SET nominee_name = NULL, nominee_relationship = NULL, exit_reason = NULL
              WHERE s.employee_id = $1
                AND (s.nominee_name IS NOT NULL OR s.nominee_relationship IS NOT NULL
                     OR s.exit_reason IS NOT NULL)'
      USING _employee_id;
  ELSE
    EXECUTE 'UPDATE public.fnf_settlements s SET exit_reason = NULL
              WHERE s.employee_id = $1 AND s.exit_reason IS NOT NULL'
      USING _employee_id;
  END IF;
  GET DIAGNOSTICS v_settlements = ROW_COUNT;

  -- Previous-employer income (0126, may not be applied yet): the employer's name only.
  IF to_regclass('public.employee_previous_employer_income') IS NOT NULL THEN
    EXECUTE 'UPDATE public.employee_previous_employer_income SET employer_name = NULL
              WHERE employee_id = $1 AND employer_name IS NOT NULL'
      USING _employee_id;
    GET DIAGNOSTICS v_prev_employers = ROW_COUNT;
  END IF;

  PERFORM set_config('app.pii_anonymise_employee', '', true);

  v_summary := jsonb_build_object(
    'documentsRemoved', v_docs,
    'receiptsKept', v_candidate.receipts_kept,
    'lettersCleared', v_letters,
    'bankChangesRemoved', v_bank,
    'payslipsCleared', v_payslips,
    'settlementsCleared', v_settlements,
    'previousEmployersCleared', v_prev_employers
  );

  INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (_actor, 'pii_anonymise', 'employees', _employee_id::text,
          jsonb_build_object('critical', true, 'retentionYears', v_years,
                             'exitDate', v_candidate.exit_date, 'counts', v_summary));

  RETURN v_summary;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.pii_anonymise_employee(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pii_anonymise_employee(uuid, uuid) TO service_role;
