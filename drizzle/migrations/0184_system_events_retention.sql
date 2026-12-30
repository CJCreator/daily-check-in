-- 0184: the old-data clean-up also trims the failed notice log (0182).
--
-- What: adds record type 'system_events' (90 days) to the retention policies and to the three
-- functions that pick, copy and delete rows. Otherwise they are as 0092 defined them.
-- Why: the log would grow without limit.
-- Undo: DELETE FROM public.retention_policies WHERE record_type = 'system_events'; re-run 0092.

INSERT INTO public.retention_policies
  (record_type, label, description, retention_days, statutory_minimum_days, action, enabled, implemented)
VALUES
  ('system_events', 'Failed notice log',
   'Notices that could not be saved or sent. No statutory minimum.', 90, 0, 'purge', true, true)
ON CONFLICT (record_type) DO NOTHING;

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
  ELSIF _type = 'system_events' THEN
    -- 0182 can be undone on its own; the rest of the clean-up must still run.
    IF to_regclass('public.system_events') IS NULL THEN
      RETURN;
    END IF;
    RETURN QUERY SELECT e.id FROM public.system_events e WHERE e.created_at < v_ts;
  ELSE
    RAISE EXCEPTION 'Retention is not implemented for record type %.', _type;
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.retention_candidates(text, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retention_candidates(text, date) TO service_role;

-- 4. Archive and delete executors --------------------------------------------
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
  ELSIF _type = 'system_events' THEN
    INSERT INTO public.retention_archive (run_id, record_type, source_id, payload)
      SELECT _run, _type, t.id, to_jsonb(t) FROM public.system_events t WHERE t.id = ANY (_ids);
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
  ELSIF _type = 'system_events' THEN
    DELETE FROM public.system_events WHERE id = ANY (_ids);
  ELSE
    RAISE EXCEPTION 'Retention is not implemented for record type %.', _type;
  END IF;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.retention_delete_rows(text, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retention_delete_rows(text, uuid[]) TO service_role;
