-- 0165: anonymisation covers tax proofs, the landlord's PAN and identity in audit details.
--
-- What:
--   1. Tax proofs are kept at least 8 years after the exit date (longer if HR's period is longer).
--      pii_proof_files_to_remove(employee) lists the stored proofs only after that, for a person
--      who is due or already anonymised. pii_kept_proof_candidates() shows HR the anonymised
--      people whose kept proofs are past it, and pii_remove_kept_proofs() clears them when HR
--      confirms. Nothing is removed on its own. Service role only.
--   2. pii_redact_jsonb(...)  Replaces identity values (and, for entries about the person,
--      identity and free-text fields) with "[removed]".
--   3. guard_audit_logs_append_only (0097): audit rows may change in one case only, inside
--      pii_anonymise_employee, and only metadata, ip_address and user_agent. No entry is deleted.
--   4. pii_anonymise_employee (0142 body): adds the two clean-ups, and clears HR's note on the
--      tax proofs where 0179 has added it (before or after this file). Amounts are kept.
-- The sign-in email is changed by the server through the sign-in service.
--
-- Why: the retention period applies to tax proofs, the landlord's PAN and audit details too.
--
-- Apply this before anonymising anyone: until then the app refuses and deletes nothing.
--
-- Undo: re-run pii_anonymise_employee from 0142 and guard_audit_logs_append_only from 0097, then
--   DROP FUNCTION IF EXISTS public.pii_proof_files_to_remove(uuid);
--   DROP FUNCTION IF EXISTS public.pii_redact_jsonb(jsonb, text[], boolean);
--   DROP FUNCTION IF EXISTS public.pii_remove_kept_proofs(uuid, uuid);
--   DROP FUNCTION IF EXISTS public.pii_kept_proof_candidates();
--   DROP FUNCTION IF EXISTS public.pii_tax_proofs_expired(date);
--   DROP FUNCTION IF EXISTS public.pii_tax_proof_min_years();

-- Tax proofs are kept at least this long after the exit date. A working figure: the accountant
-- confirms it. TAX_PROOF_MIN_YEARS in pii-retention.ts is the same number.
CREATE OR REPLACE FUNCTION public.pii_tax_proof_min_years()
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT 8;
$$;
REVOKE ALL ON FUNCTION public.pii_tax_proof_min_years() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pii_tax_proof_min_years() TO service_role;

-- True once the longer of that and HR's own period has passed. Never without an exit date.
CREATE OR REPLACE FUNCTION public.pii_tax_proofs_expired(_exit_date date)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT coalesce(
    (now() AT TIME ZONE 'Asia/Kolkata')::date
      > (_exit_date + make_interval(years =>
          greatest(public.pii_tax_proof_min_years(), public.pii_retention_years())))::date,
    false);
$$;
REVOKE ALL ON FUNCTION public.pii_tax_proofs_expired(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pii_tax_proofs_expired(date) TO service_role;

CREATE OR REPLACE FUNCTION public.pii_proof_files_to_remove(_employee_id uuid)
RETURNS TABLE (storage_path text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT o.name FROM storage.objects o
  JOIN public.employees e ON e.id = _employee_id
  WHERE o.bucket_id = 'employee-documents'
    AND o.name LIKE _employee_id::text || '/tax-proof-%'
    AND public.pii_tax_proofs_expired(e.exit_date)
    AND NOT e.active
    AND (EXISTS (SELECT 1 FROM public.pii_retention_candidates() c WHERE c.employee_id = e.id)
      OR EXISTS (SELECT 1 FROM public.pii_anonymised_employees a WHERE a.employee_id = e.id));
$$;
REVOKE ALL ON FUNCTION public.pii_proof_files_to_remove(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pii_proof_files_to_remove(uuid) TO service_role;

-- Anonymised people whose kept proofs are now past the period, waiting for HR.
CREATE OR REPLACE FUNCTION public.pii_kept_proof_candidates()
RETURNS TABLE (employee_id uuid, employee_code text, name text, exit_date date, files integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT e.id, e.employee_code, e.name, e.exit_date, f.files
  FROM public.pii_anonymised_employees a
  JOIN public.employees e ON e.id = a.employee_id
  CROSS JOIN LATERAL (
    SELECT count(*)::integer AS files FROM storage.objects o
    WHERE o.bucket_id = 'employee-documents' AND o.name LIKE e.id::text || '/tax-proof-%'
  ) f
  WHERE NOT e.active
    AND public.pii_tax_proofs_expired(e.exit_date)
    AND (f.files > 0 OR EXISTS (
      SELECT 1 FROM public.employee_tax_declarations d
      WHERE d.employee_id = e.id AND coalesce(d.proof_documents, '[]'::jsonb) <> '[]'::jsonb))
  ORDER BY e.exit_date, e.id;
$$;
REVOKE ALL ON FUNCTION public.pii_kept_proof_candidates() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pii_kept_proof_candidates() TO service_role;

-- Clears the list of proofs once the server has removed the files, with its audit entry.
CREATE OR REPLACE FUNCTION public.pii_remove_kept_proofs(_employee_id uuid, _actor uuid)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  IF _actor IS NULL THEN
    RAISE EXCEPTION 'Removing tax proofs needs the signed-in HR person who confirmed it.';
  END IF;
  PERFORM 1 FROM public.employees e WHERE e.id = _employee_id FOR UPDATE;
  IF NOT EXISTS (
    SELECT 1 FROM public.pii_kept_proof_candidates() c WHERE c.employee_id = _employee_id
  ) THEN
    RAISE EXCEPTION 'These tax proofs are still being kept, or there are none left.'
      USING ERRCODE = 'check_violation';
  END IF;

  UPDATE public.employee_tax_declarations d SET proof_documents = '[]'::jsonb
  WHERE d.employee_id = _employee_id
    AND coalesce(d.proof_documents, '[]'::jsonb) <> '[]'::jsonb;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (_actor, 'pii_remove_tax_proofs', 'employees', _employee_id::text,
          jsonb_build_object('critical', true, 'declarationsCleared', v_count));
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.pii_remove_kept_proofs(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pii_remove_kept_proofs(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.pii_redact_jsonb(_value jsonb, _identity text[], _by_field boolean)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_text text;
BEGIN
  CASE jsonb_typeof(_value)
    WHEN 'object' THEN
      RETURN coalesce((
        SELECT jsonb_object_agg(f.key, CASE
          WHEN _by_field AND jsonb_typeof(f.value) <> 'null' AND f.key ~*
            '(name|email|phone|address|account|ifsc|landlord|nominee|emergency|reason|comment|note|remark|title|condition|^pan$|_pan$|^uan$|^dob$|^esi_?number$)'
          THEN '"[removed]"'::jsonb
          ELSE public.pii_redact_jsonb(f.value, _identity, _by_field)
        END)
        FROM jsonb_each(_value) f
      ), '{}'::jsonb);
    WHEN 'array' THEN
      RETURN coalesce((
        SELECT jsonb_agg(public.pii_redact_jsonb(e.value, _identity, _by_field) ORDER BY e.ordinality)
        FROM jsonb_array_elements(_value) WITH ORDINALITY e
      ), '[]'::jsonb);
    WHEN 'string' THEN
      v_text := lower(_value #>> '{}');
      IF EXISTS (
        SELECT 1 FROM unnest(_identity) i
        WHERE v_text = lower(i) OR (length(i) >= 6 AND strpos(v_text, lower(i)) > 0)
      ) THEN
        RETURN '"[removed]"'::jsonb;
      END IF;
      RETURN _value;
    ELSE
      RETURN _value;
  END CASE;
END;
$$;
REVOKE ALL ON FUNCTION public.pii_redact_jsonb(jsonb, text[], boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pii_redact_jsonb(jsonb, text[], boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.guard_audit_logs_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF public.pii_anonymise_exempt(
         NULLIF(current_setting('app.pii_anonymise_employee', true), '')::uuid,
         to_jsonb(OLD), to_jsonb(NEW), ARRAY['metadata', 'ip_address', 'user_agent']) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only: audit rows cannot be updated, deleted or truncated.'
    USING ERRCODE = 'restrict_violation';
END;
$$;
REVOKE EXECUTE ON FUNCTION public.guard_audit_logs_append_only() FROM PUBLIC, anon, authenticated;

-- pii_anonymise_employee (0142) ------------------------------------------------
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
  v_user uuid;
  v_email text;
  v_identity text[];
  v_declarations integer := 0;
  v_audit integer := 0;
  v_keep_proofs boolean;
  v_table record;
  v_ids text[];
  v_owned text[] := '{}';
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

  -- Read before anything is cleared: these are the values to take out of the audit details.
  SELECT e.user_id, e.email INTO v_user, v_email FROM public.employees e WHERE e.id = _employee_id;
  SELECT coalesce(array_agg(DISTINCT x.value) FILTER (WHERE length(x.value) >= 3), '{}') INTO v_identity
  FROM (
    SELECT unnest(ARRAY[e.name, e.email, e.pan, e.uan, e.esi_number, e.phone_number,
      e.current_address, e.permanent_address, e.bank_account_number, e.bank_account_holder_name,
      e.emergency_contact_name, e.emergency_contact_phone, e.dob::text]) AS value
    FROM public.employees e WHERE e.id = _employee_id
    UNION ALL
    SELECT unnest(ARRAY[p.employee_name, p.pan, p.uan, p.esi_number])
    FROM public.payslips p WHERE p.employee_id = _employee_id
    UNION ALL
    SELECT d.landlord_pan FROM public.employee_tax_declarations d WHERE d.employee_id = _employee_id
  ) x;

  -- The ids of this person's own records, read before any are deleted: many audit entries name
  -- only the record (a settlement, a document), not the person.
  FOR v_table IN
    SELECT c.oid::regclass AS name
    FROM pg_class c
    JOIN pg_attribute i ON i.attrelid = c.oid AND i.attname = 'id' AND NOT i.attisdropped
      AND i.atttypid = 'uuid'::regtype
    JOIN pg_attribute o ON o.attrelid = c.oid AND o.attname = 'employee_id' AND NOT o.attisdropped
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
  LOOP
    EXECUTE format('SELECT array_agg(id::text) FROM %s WHERE employee_id = $1', v_table.name)
      INTO v_ids USING _employee_id;
    v_owned := v_owned || coalesce(v_ids, '{}');
  END LOOP;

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

  -- Declarations keep their amounts; the landlord's PAN goes. The proofs and their list stay
  -- until their own period ends; past it, the server has already deleted the files.
  v_keep_proofs := NOT public.pii_tax_proofs_expired(v_candidate.exit_date);
  UPDATE public.employee_tax_declarations d
     SET landlord_pan = NULL,
         proof_documents = CASE WHEN v_keep_proofs THEN d.proof_documents ELSE '[]'::jsonb END
   WHERE d.employee_id = _employee_id
     AND (d.landlord_pan IS NOT NULL
       OR (NOT v_keep_proofs AND coalesce(d.proof_documents, '[]'::jsonb) <> '[]'::jsonb));
  GET DIAGNOSTICS v_declarations = ROW_COUNT;

  -- HR's note on the proofs (0179, may not be applied yet) is free text written to this person.
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'employee_tax_declarations'
      AND column_name = 'verification_note'
  ) THEN
    EXECUTE 'UPDATE public.employee_tax_declarations SET verification_note = NULL
              WHERE employee_id = $1 AND verification_note IS NOT NULL'
      USING _employee_id;
  END IF;

  -- Audit entries stay; identity inside them is replaced. Entries about this person lose every
  -- identity and free-text field; entries that only mention them lose their own values.
  UPDATE public.audit_logs a
     SET metadata = public.pii_redact_jsonb(a.metadata, v_identity,
           coalesce(a.entity_id IN (_employee_id::text, v_user::text), false)
             OR coalesce(a.entity_id = ANY(v_owned), false)
             OR coalesce(a.metadata ->> 'employeeId' = _employee_id::text, false)
             OR coalesce(a.metadata ->> 'employee_id' = _employee_id::text, false)
             OR coalesce(a.metadata ->> 'leaveRequestId' = ANY(v_owned), false)
             OR coalesce(a.metadata ->> 'targetEmployeeId' = _employee_id::text, false)),
         ip_address = CASE WHEN a.actor_user_id = v_user THEN NULL ELSE a.ip_address END,
         user_agent = CASE WHEN a.actor_user_id = v_user THEN NULL ELSE a.user_agent END
   WHERE a.entity_id IN (_employee_id::text, v_user::text)
      OR a.entity_id = ANY(v_owned)
      OR a.metadata ->> 'leaveRequestId' = ANY(v_owned)
      OR a.actor_user_id = v_user
      OR strpos(a.metadata::text, _employee_id::text) > 0
      OR (length(v_email) >= 6 AND strpos(lower(a.metadata::text), lower(v_email)) > 0);
  GET DIAGNOSTICS v_audit = ROW_COUNT;

  PERFORM set_config('app.pii_anonymise_employee', '', true);

  v_summary := jsonb_build_object(
    'documentsRemoved', v_docs,
    'receiptsKept', v_candidate.receipts_kept,
    'lettersCleared', v_letters,
    'bankChangesRemoved', v_bank,
    'payslipsCleared', v_payslips,
    'settlementsCleared', v_settlements,
    'previousEmployersCleared', v_prev_employers,
    'declarationsCleared', v_declarations,
    'auditEntriesRedacted', v_audit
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
