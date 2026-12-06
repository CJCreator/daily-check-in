-- -----------------------------------------------------------------------------
-- 0137. Privacy and retention (wave 6, item 5). DPDP Act 2023 and statutory record keeping.
--
-- 1. pii_retention_settings  One row holding retention_years: how long a former employee's
--                            personal data is kept after their exit date. Defaults to 8 until the
--                            company's CA confirms the Statutory Retention Period (CONTEXT.md).
-- 2. pii_retention_candidates()
--                            The single definition of who is due for anonymisation. A person is
--                            listed only when ALL of these hold:
--                              * not active, and archived (is_archived or settled_and_archived);
--                              * alumni access has ended (or was never granted);
--                              * exit_date is set (no exit date means never listed);
--                              * today in IST is after exit_date + retention_years (calendar years);
--                              * not already anonymised.
--                            Current employees can never appear.
-- 3. pii_anonymise_employee(employee, actor)
--                            Re-checks the person is listed, then in one transaction:
--                              * replaces name and email with placeholders, and clears PAN, UAN, ESI
--                                number, bank details, addresses, date of birth, phone numbers,
--                                emergency contact and exit reason on public.employees;
--                              * deletes their bank detail change requests (when 0120 is applied);
--                              * clears the filled-in values of their issued letters (the letter
--                                number stays, as a register entry);
--                              * deletes their stored documents, except receipts that back a
--                                reimbursement claim (financial vouchers are kept);
--                              * records the anonymisation and writes a critical audit row holding
--                                ids and counts only, never the erased values.
--                            The server removes the stored files (employee-documents bucket) BEFORE
--                            calling this, using pii_documents_to_remove() for the exact list.
--                            Wage, attendance, leave and payroll rows are not changed: they keep
--                            pointing at the employee id, whose direct identifiers are now gone.
-- 4. data_requests           The HR Data Request log (see, correct, erase) with a due date and
--                            status. Logging or closing an erase request never anonymises anyone;
--                            anonymisation only follows the rules above.
--
-- Access: every new table has RLS enabled with no policies, and no browser role holds any
-- privilege. Reads and writes go through server functions using the service role, which check the
-- HR permission (people.edit at company scope) first.
--
-- Before this runs, the Data Requests page says the feature is not switched on yet, and nothing is
-- anonymised. No schedule is added here.
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.pii_anonymise_employee(uuid, uuid);
--   DROP FUNCTION IF EXISTS public.pii_documents_to_remove(uuid);
--   DROP FUNCTION IF EXISTS public.pii_retention_candidates();
--   DROP FUNCTION IF EXISTS public.pii_retention_years();
--   DROP TABLE IF EXISTS public.data_requests;
--   DROP TABLE IF EXISTS public.pii_anonymised_employees;
--   DROP TABLE IF EXISTS public.pii_retention_settings;
--   DROP FUNCTION IF EXISTS public.guard_data_request();
-- -----------------------------------------------------------------------------

-- 1. Setting -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pii_retention_settings (
  id boolean PRIMARY KEY DEFAULT true,
  retention_years integer NOT NULL DEFAULT 8,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pii_retention_settings_single_row CHECK (id),
  -- 3 years is the shortest statutory floor already used in 0092 (labour registers).
  CONSTRAINT pii_retention_settings_years CHECK (retention_years BETWEEN 3 AND 30)
);

INSERT INTO public.pii_retention_settings (id, retention_years)
VALUES (true, 8)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.pii_retention_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pii_retention_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON public.pii_retention_settings TO service_role;

CREATE OR REPLACE FUNCTION public.pii_retention_years()
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE((SELECT s.retention_years FROM public.pii_retention_settings s WHERE s.id), 8);
$$;
REVOKE EXECUTE ON FUNCTION public.pii_retention_years() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pii_retention_years() TO service_role;

-- 2. Who has been anonymised --------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pii_anonymised_employees (
  employee_id uuid PRIMARY KEY REFERENCES public.employees (id) ON DELETE RESTRICT,
  anonymised_at timestamptz NOT NULL DEFAULT now(),
  anonymised_by uuid NOT NULL,
  retention_years integer NOT NULL,
  exit_date date NOT NULL,
  -- Counts only (documents removed, letters cleared, ...). Never the erased values.
  summary jsonb NOT NULL DEFAULT '{}'::jsonb
);

ALTER TABLE public.pii_anonymised_employees ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pii_anonymised_employees FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.pii_anonymised_employees TO service_role;

-- 3. Candidates ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pii_retention_candidates()
RETURNS TABLE (
  employee_id uuid,
  employee_code text,
  name text,
  exit_date date,
  eligible_from date,
  documents_to_remove integer,
  receipts_kept integer,
  letters integer
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH params AS (
    SELECT public.pii_retention_years() AS years,
           (now() AT TIME ZONE 'Asia/Kolkata')::date AS today
  ),
  due AS (
    SELECT e.id, e.employee_code, e.name, e.exit_date,
           ((e.exit_date + make_interval(years => p.years))::date + 1) AS eligible_from,
           p.today
    FROM public.employees e
    CROSS JOIN params p
    WHERE e.exit_date IS NOT NULL
      AND NOT e.active
      AND (e.is_archived OR e.offboarding_status = 'settled_and_archived')
      AND (e.alumni_access_until IS NULL OR e.alumni_access_until < now())
      AND NOT EXISTS (SELECT 1 FROM public.pii_anonymised_employees a WHERE a.employee_id = e.id)
  )
  SELECT d.id, d.employee_code, d.name, d.exit_date, d.eligible_from,
         (SELECT count(*)::integer FROM public.employee_documents doc
            WHERE doc.employee_id = d.id
              AND NOT EXISTS (SELECT 1 FROM public.reimbursement_claims rc WHERE rc.receipt_document_id = doc.id)),
         (SELECT count(*)::integer FROM public.employee_documents doc
            WHERE doc.employee_id = d.id
              AND EXISTS (SELECT 1 FROM public.reimbursement_claims rc WHERE rc.receipt_document_id = doc.id)),
         (SELECT count(*)::integer FROM public.issued_letters l WHERE l.employee_id = d.id)
  FROM due d
  WHERE d.today >= d.eligible_from
  ORDER BY d.exit_date, d.id;
$$;
REVOKE EXECUTE ON FUNCTION public.pii_retention_candidates() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pii_retention_candidates() TO service_role;

-- The stored files the server must remove before anonymising (same rule as the delete below).
CREATE OR REPLACE FUNCTION public.pii_documents_to_remove(_employee_id uuid)
RETURNS TABLE (document_id uuid, storage_path text)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT doc.id, doc.storage_path
  FROM public.employee_documents doc
  WHERE doc.employee_id = _employee_id
    AND EXISTS (SELECT 1 FROM public.pii_retention_candidates() c WHERE c.employee_id = _employee_id)
    AND NOT EXISTS (SELECT 1 FROM public.reimbursement_claims rc WHERE rc.receipt_document_id = doc.id);
$$;
REVOKE EXECUTE ON FUNCTION public.pii_documents_to_remove(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pii_documents_to_remove(uuid) TO service_role;

-- 4. Anonymise one person ------------------------------------------------------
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

  UPDATE public.employees e SET
    name = 'Former employee ' || COALESCE(e.employee_code, left(e.id::text, 8)),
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

  v_summary := jsonb_build_object(
    'documentsRemoved', v_docs,
    'receiptsKept', v_candidate.receipts_kept,
    'lettersCleared', v_letters,
    'bankChangesRemoved', v_bank
  );

  INSERT INTO public.pii_anonymised_employees
    (employee_id, anonymised_by, retention_years, exit_date, summary)
  VALUES (_employee_id, _actor, v_years, v_candidate.exit_date, v_summary);

  INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (_actor, 'pii_anonymise', 'employees', _employee_id::text,
          jsonb_build_object('critical', true, 'retentionYears', v_years,
                             'exitDate', v_candidate.exit_date, 'counts', v_summary));

  RETURN v_summary;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.pii_anonymise_employee(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pii_anonymise_employee(uuid, uuid) TO service_role;

-- 5. Data Request log ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.data_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid REFERENCES public.employees (id) ON DELETE SET NULL,
  requester_name text NOT NULL,
  requester_contact text,
  request_type text NOT NULL,
  details text NOT NULL DEFAULT '',
  received_on date NOT NULL,
  due_on date NOT NULL,
  status text NOT NULL DEFAULT 'open',
  outcome text,
  closed_at timestamptz,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT data_requests_type CHECK (request_type IN ('see', 'correct', 'erase')),
  CONSTRAINT data_requests_status CHECK (status IN ('open', 'in_progress', 'completed', 'refused')),
  CONSTRAINT data_requests_due_after_received CHECK (due_on >= received_on),
  CONSTRAINT data_requests_name_length CHECK (length(btrim(requester_name)) BETWEEN 1 AND 200),
  CONSTRAINT data_requests_contact_length CHECK (requester_contact IS NULL OR length(requester_contact) <= 200),
  CONSTRAINT data_requests_details_length CHECK (length(details) <= 4000),
  CONSTRAINT data_requests_outcome_length CHECK (outcome IS NULL OR length(outcome) <= 4000),
  CONSTRAINT data_requests_closed_fields CHECK (
    (status IN ('completed', 'refused') AND closed_at IS NOT NULL AND outcome IS NOT NULL AND length(btrim(outcome)) > 0)
    OR (status IN ('open', 'in_progress') AND closed_at IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS data_requests_status_due_idx ON public.data_requests (status, due_on);
CREATE INDEX IF NOT EXISTS data_requests_employee_idx ON public.data_requests (employee_id);

-- What was asked, by whom and when never changes, and a closed request stays closed.
CREATE OR REPLACE FUNCTION public.guard_data_request()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Data requests are a log and cannot be deleted.';
  END IF;
  IF NEW.request_type IS DISTINCT FROM OLD.request_type
     OR NEW.requester_name IS DISTINCT FROM OLD.requester_name
     OR NEW.received_on IS DISTINCT FROM OLD.received_on
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'What was requested, by whom and when cannot be changed.';
  END IF;
  IF OLD.status IN ('completed', 'refused') THEN
    RAISE EXCEPTION 'A closed data request cannot be changed. Log a new request instead.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.guard_data_request() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS data_requests_guard ON public.data_requests;
CREATE TRIGGER data_requests_guard
  BEFORE UPDATE OR DELETE ON public.data_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_data_request();

ALTER TABLE public.data_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.data_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.data_requests TO service_role;
