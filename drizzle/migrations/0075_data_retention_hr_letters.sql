CREATE TABLE IF NOT EXISTS public.retention_policies (
  record_type text PRIMARY KEY,
  label text NOT NULL,
  description text NOT NULL DEFAULT '',
  retention_days integer NOT NULL,
  statutory_minimum_days integer NOT NULL DEFAULT 0,
  action text NOT NULL DEFAULT 'archive',
  enabled boolean NOT NULL DEFAULT false,
  implemented boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT retention_policies_action_check CHECK (action IN ('archive', 'purge')),
  CONSTRAINT retention_policies_positive CHECK (retention_days > 0 AND statutory_minimum_days >= 0),
  CONSTRAINT retention_policies_statutory_floor CHECK (retention_days >= statutory_minimum_days),
  CONSTRAINT retention_policies_never_audit CHECK (record_type <> 'audit_logs'),
  CONSTRAINT retention_policies_enabled_needs_executor CHECK (NOT enabled OR implemented)
);

ALTER TABLE public.retention_policies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "retention policies readable by settings managers" ON public.retention_policies;
CREATE POLICY "retention policies readable by settings managers" ON public.retention_policies
  FOR SELECT TO authenticated
  USING (public.has_org_permission('settings.manage'));

REVOKE ALL ON public.retention_policies FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.retention_policies TO authenticated;
GRANT SELECT, UPDATE ON public.retention_policies TO service_role;

CREATE OR REPLACE FUNCTION public.guard_retention_policy()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated', 'service_role') THEN
    IF TG_OP IN ('INSERT', 'DELETE') THEN
      RAISE EXCEPTION 'Retention record types are added or removed by a migration only.';
    END IF;
    IF NEW.record_type IS DISTINCT FROM OLD.record_type
       OR NEW.statutory_minimum_days IS DISTINCT FROM OLD.statutory_minimum_days
       OR NEW.implemented IS DISTINCT FROM OLD.implemented THEN
      RAISE EXCEPTION 'The statutory minimum can only be changed by a migration.';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.guard_retention_policy() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_retention_policy_guard ON public.retention_policies;
CREATE TRIGGER trg_retention_policy_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.retention_policies
  FOR EACH ROW EXECUTE FUNCTION public.guard_retention_policy();

CREATE TABLE IF NOT EXISTS public.retention_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT now(),
  mode text NOT NULL,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_by uuid,
  CONSTRAINT retention_runs_mode_check CHECK (mode IN ('dry_run', 'execute'))
);
CREATE INDEX IF NOT EXISTS retention_runs_started_at_idx ON public.retention_runs (started_at DESC);

ALTER TABLE public.retention_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "retention runs readable by settings managers" ON public.retention_runs;
CREATE POLICY "retention runs readable by settings managers" ON public.retention_runs
  FOR SELECT TO authenticated
  USING (public.has_org_permission('settings.manage'));

REVOKE ALL ON public.retention_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.retention_runs TO authenticated;
GRANT SELECT, INSERT ON public.retention_runs TO service_role;

CREATE TABLE IF NOT EXISTS public.retention_archive (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid REFERENCES public.retention_runs (id),
  record_type text NOT NULL,
  source_id uuid NOT NULL,
  payload jsonb NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT retention_archive_never_audit CHECK (record_type <> 'audit_logs')
);
CREATE INDEX IF NOT EXISTS retention_archive_type_idx ON public.retention_archive (record_type, archived_at);

ALTER TABLE public.retention_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.retention_archive FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.retention_archive TO service_role;

CREATE OR REPLACE FUNCTION public.retention_cutoff(_days integer)
RETURNS date
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT ((now() AT TIME ZONE 'Asia/Kolkata')::date - _days);
$$;
REVOKE EXECUTE ON FUNCTION public.retention_cutoff(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retention_cutoff(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.retention_in_open_run(_date date)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.payroll_runs r
    WHERE r.status <> 'published' AND _date BETWEEN r.period_start AND r.period_end
  );
$$;
REVOKE EXECUTE ON FUNCTION public.retention_in_open_run(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retention_in_open_run(date) TO service_role;

CREATE OR REPLACE FUNCTION public.retention_employee_archived(_employee_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.employees e
    WHERE e.id = _employee_id
      AND (e.is_archived OR e.offboarding_status = 'settled_and_archived')
  );
$$;
REVOKE EXECUTE ON FUNCTION public.retention_employee_archived(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retention_employee_archived(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.retention_candidates(_type text, _cutoff date)
RETURNS SETOF uuid
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_ts timestamptz := (_cutoff::timestamp AT TIME ZONE 'Asia/Kolkata');
BEGIN
  IF _type = 'audit_logs' THEN
    RAISE EXCEPTION 'audit_logs is never subject to retention.';
  END IF;

  IF _type = 'attendance_entries' THEN
    RETURN QUERY
      SELECT a.id FROM public.attendance_entries a
      WHERE a.date < _cutoff
        AND public.retention_employee_archived(a.employee_id)
        AND NOT public.retention_in_open_run(a.date);
  ELSIF _type = 'work_sessions' THEN
    RETURN QUERY
      SELECT s.id FROM public.work_sessions s
      WHERE s.date < _cutoff
        AND public.retention_employee_archived(s.employee_id)
        AND NOT public.retention_in_open_run(s.date);
  ELSIF _type = 'leave_requests' THEN
    RETURN QUERY
      SELECT l.id FROM public.leave_requests l
      WHERE l.date < _cutoff
        AND public.retention_employee_archived(l.employee_id)
        AND NOT public.retention_in_open_run(l.date)
        AND NOT EXISTS (SELECT 1 FROM public.payroll_run_overrides o WHERE o.leave_request_id = l.id);
  ELSIF _type = 'leave_balances' THEN
    RETURN QUERY
      SELECT b.id FROM public.leave_balances b
      WHERE make_date(b.year, 12, 31) < _cutoff
        AND public.retention_employee_archived(b.employee_id);
  ELSIF _type = 'notifications' THEN
    RETURN QUERY SELECT n.id FROM public.notifications n WHERE n.created_at < v_ts;
  ELSIF _type = 'notification_emails_sent' THEN
    RETURN QUERY SELECT n.id FROM public.notification_emails_sent n WHERE n.sent_at < v_ts;
  ELSIF _type = 'cron_job_runs' THEN
    RETURN QUERY SELECT c.id FROM public.cron_job_runs c WHERE c.started_at < v_ts;
  ELSE
    RAISE EXCEPTION 'Retention is not implemented for record type %.', _type;
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.retention_candidates(text, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retention_candidates(text, date) TO service_role;

CREATE OR REPLACE FUNCTION public.retention_archive_rows(_type text, _ids uuid[], _run uuid)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_n integer;
BEGIN
  IF _type = 'attendance_entries' THEN
    INSERT INTO public.retention_archive (run_id, record_type, source_id, payload)
      SELECT _run, _type, t.id, to_jsonb(t) FROM public.attendance_entries t WHERE t.id = ANY (_ids);
  ELSIF _type = 'work_sessions' THEN
    INSERT INTO public.retention_archive (run_id, record_type, source_id, payload)
      SELECT _run, _type, t.id,
        to_jsonb(t)
          || jsonb_build_object(
               'breaks', COALESCE((SELECT jsonb_agg(to_jsonb(b)) FROM public.work_breaks b WHERE b.session_id = t.id), '[]'::jsonb),
               'corrections', COALESCE((SELECT jsonb_agg(to_jsonb(c)) FROM public.work_session_corrections c WHERE c.session_id = t.id), '[]'::jsonb))
      FROM public.work_sessions t WHERE t.id = ANY (_ids);
  ELSIF _type = 'leave_requests' THEN
    INSERT INTO public.retention_archive (run_id, record_type, source_id, payload)
      SELECT _run, _type, t.id,
        to_jsonb(t)
          || jsonb_build_object(
               'events', COALESCE((SELECT jsonb_agg(to_jsonb(e)) FROM public.leave_request_events e WHERE e.request_id = t.id), '[]'::jsonb))
      FROM public.leave_requests t WHERE t.id = ANY (_ids);
  ELSIF _type = 'leave_balances' THEN
    INSERT INTO public.retention_archive (run_id, record_type, source_id, payload)
      SELECT _run, _type, t.id, to_jsonb(t) FROM public.leave_balances t WHERE t.id = ANY (_ids);
  ELSIF _type = 'notifications' THEN
    INSERT INTO public.retention_archive (run_id, record_type, source_id, payload)
      SELECT _run, _type, t.id, to_jsonb(t) FROM public.notifications t WHERE t.id = ANY (_ids);
  ELSIF _type = 'notification_emails_sent' THEN
    INSERT INTO public.retention_archive (run_id, record_type, source_id, payload)
      SELECT _run, _type, t.id, to_jsonb(t) FROM public.notification_emails_sent t WHERE t.id = ANY (_ids);
  ELSIF _type = 'cron_job_runs' THEN
    INSERT INTO public.retention_archive (run_id, record_type, source_id, payload)
      SELECT _run, _type, t.id, to_jsonb(t) FROM public.cron_job_runs t WHERE t.id = ANY (_ids);
  ELSE
    RAISE EXCEPTION 'Retention is not implemented for record type %.', _type;
  END IF;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.retention_archive_rows(text, uuid[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retention_archive_rows(text, uuid[], uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.retention_delete_rows(_type text, _ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_n integer;
BEGIN
  IF _type = 'attendance_entries' THEN
    DELETE FROM public.attendance_entries WHERE id = ANY (_ids);
  ELSIF _type = 'work_sessions' THEN
    DELETE FROM public.work_sessions WHERE id = ANY (_ids);
  ELSIF _type = 'leave_requests' THEN
    DELETE FROM public.leave_requests WHERE id = ANY (_ids);
  ELSIF _type = 'leave_balances' THEN
    DELETE FROM public.leave_balances WHERE id = ANY (_ids);
  ELSIF _type = 'notifications' THEN
    DELETE FROM public.notifications WHERE id = ANY (_ids);
  ELSIF _type = 'notification_emails_sent' THEN
    DELETE FROM public.notification_emails_sent WHERE id = ANY (_ids);
  ELSIF _type = 'cron_job_runs' THEN
    DELETE FROM public.cron_job_runs WHERE id = ANY (_ids);
  ELSE
    RAISE EXCEPTION 'Retention is not implemented for record type %.', _type;
  END IF;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.retention_delete_rows(text, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retention_delete_rows(text, uuid[]) TO service_role;

CREATE OR REPLACE FUNCTION public.retention_run(_mode text, _started_by uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_run uuid := gen_random_uuid();
  v_counts jsonb := '{}'::jsonb;
  v_policy record;
  v_ids uuid[];
  v_n integer;
  v_last_change timestamptz;
BEGIN
  IF _mode NOT IN ('dry_run', 'execute') THEN
    RAISE EXCEPTION 'Unknown retention mode %.', _mode;
  END IF;

  IF _mode = 'execute' THEN
    SELECT max(updated_at) INTO v_last_change FROM public.retention_policies;
    IF NOT EXISTS (
      SELECT 1 FROM public.retention_runs r
      WHERE r.mode = 'dry_run'
        AND r.started_at > now() - interval '24 hours'
        AND r.started_at >= COALESCE(v_last_change, '-infinity'::timestamptz)
    ) THEN
      RAISE EXCEPTION 'Run a fresh dry run before purging. Policies changed or the last dry run is more than 24 hours old.';
    END IF;
    IF _started_by IS NULL THEN
      RAISE EXCEPTION 'A purge needs the signed-in admin who requested it.';
    END IF;
  END IF;

  INSERT INTO public.retention_runs (id, mode, counts, started_by)
  VALUES (v_run, _mode, '{}'::jsonb, _started_by);

  FOR v_policy IN
    SELECT * FROM public.retention_policies
    WHERE enabled AND implemented
    ORDER BY record_type
  LOOP
    SELECT COALESCE(array_agg(c), ARRAY[]::uuid[]) INTO v_ids
    FROM public.retention_candidates(v_policy.record_type, public.retention_cutoff(v_policy.retention_days)) AS c;

    IF _mode = 'execute' AND cardinality(v_ids) > 0 THEN
      IF v_policy.action = 'archive' THEN
        PERFORM public.retention_archive_rows(v_policy.record_type, v_ids, v_run);
      END IF;
      v_n := public.retention_delete_rows(v_policy.record_type, v_ids);
    ELSE
      v_n := cardinality(v_ids);
    END IF;
    v_counts := v_counts || jsonb_build_object(v_policy.record_type, v_n);
  END LOOP;

  UPDATE public.retention_runs SET counts = v_counts WHERE id = v_run;

  IF _mode = 'execute' THEN
    INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
    VALUES (_started_by, 'retention_purge', 'retention_runs', v_run::text,
            jsonb_build_object('critical', true, 'runId', v_run, 'counts', v_counts));
  END IF;

  RETURN jsonb_build_object('run_id', v_run, 'mode', _mode, 'counts', v_counts);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.retention_run(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retention_run(text, uuid) TO service_role;

CREATE TABLE IF NOT EXISTS public.letter_templates (
  key text PRIMARY KEY,
  label text NOT NULL,
  body text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT letter_templates_key CHECK (key IN ('offer', 'appointment', 'experience', 'relieving')),
  CONSTRAINT letter_templates_label_not_blank CHECK (length(btrim(label)) > 0),
  CONSTRAINT letter_templates_body_not_blank CHECK (length(btrim(body)) > 0)
);

CREATE TABLE IF NOT EXISTS public.letter_counters (
  letter_type text NOT NULL,
  year integer NOT NULL,
  last_number integer NOT NULL DEFAULT 0,
  PRIMARY KEY (letter_type, year),
  CONSTRAINT letter_counters_type CHECK (letter_type IN ('offer', 'appointment', 'experience', 'relieving')),
  CONSTRAINT letter_counters_number CHECK (last_number >= 0)
);

CREATE OR REPLACE FUNCTION public.next_letter_number(_letter_type text, _year integer)
RETURNS integer
LANGUAGE sql
SET search_path = public
AS $$
  INSERT INTO public.letter_counters AS c (letter_type, year, last_number)
  VALUES (_letter_type, _year, 1)
  ON CONFLICT (letter_type, year)
  DO UPDATE SET last_number = c.last_number + 1
  RETURNING c.last_number;
$$;

REVOKE EXECUTE ON FUNCTION public.next_letter_number(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_letter_number(text, integer) TO service_role;

CREATE TABLE IF NOT EXISTS public.issued_letters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  template_key text NOT NULL REFERENCES public.letter_templates(key) ON DELETE RESTRICT,
  letter_number text NOT NULL,
  variables jsonb NOT NULL DEFAULT '{}'::jsonb,
  salary_included boolean NOT NULL DEFAULT false,
  document_id uuid REFERENCES public.employee_documents(id) ON DELETE SET NULL,
  issued_by uuid,
  issued_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT issued_letters_number_format CHECK (letter_number ~ '^[A-Z]{3}/[0-9]{4}/[0-9]{4,}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS issued_letters_number_unique ON public.issued_letters (letter_number);
CREATE INDEX IF NOT EXISTS issued_letters_employee_idx
  ON public.issued_letters (employee_id, issued_at DESC);

CREATE OR REPLACE FUNCTION public.guard_issued_letter()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_status text;
BEGIN
  IF NEW.template_key IN ('experience', 'relieving') THEN
    SELECT e.offboarding_status INTO v_status FROM public.employees e WHERE e.id = NEW.employee_id;
    IF v_status IS NULL OR v_status = 'active' THEN
      RAISE EXCEPTION 'An experience or relieving letter can only be issued once the employee is in offboarding or has left.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_issued_letter ON public.issued_letters;
CREATE TRIGGER guard_issued_letter
  BEFORE INSERT ON public.issued_letters
  FOR EACH ROW EXECUTE FUNCTION public.guard_issued_letter();

REVOKE EXECUTE ON FUNCTION public.guard_issued_letter() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.letter_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.letter_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.issued_letters ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.letter_templates FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.letter_counters FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.issued_letters FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.letter_templates TO authenticated;
GRANT SELECT ON public.issued_letters TO authenticated;
GRANT ALL ON public.letter_templates TO service_role;
GRANT ALL ON public.letter_counters TO service_role;
GRANT ALL ON public.issued_letters TO service_role;

DROP POLICY IF EXISTS "letter templates readable by letter issuers" ON public.letter_templates;
CREATE POLICY "letter templates readable by letter issuers" ON public.letter_templates
  FOR SELECT TO authenticated
  USING (public.has_org_permission('letters.issue'));

DROP POLICY IF EXISTS "issued letters readable by letter issuers" ON public.issued_letters;
CREATE POLICY "issued letters readable by letter issuers" ON public.issued_letters
  FOR SELECT TO authenticated
  USING (public.has_org_permission('letters.issue'));

DROP POLICY IF EXISTS "issued letters readable by their employee" ON public.issued_letters;
CREATE POLICY "issued letters readable by their employee" ON public.issued_letters
  FOR SELECT TO authenticated
  USING (
    employee_id = public.current_employee_id()
    AND public.alumni_access_active(employee_id)
  );