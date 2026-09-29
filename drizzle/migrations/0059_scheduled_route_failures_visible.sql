-- 0059_scheduled_route_failures_visible.sql
--
-- Audit findings R1 / N8. trigger_scheduled_route() used to RAISE NOTICE and return when the base
-- URL or the job's token was missing (or, since 0056, when the path was not a cron route). A NOTICE
-- goes to the database log, which nobody watches, so a schedule that was never wired up looked
-- exactly like one that was fine. A skipped call now leaves a failed run in cron_job_runs, which the
-- System Health screen reads, once per reason per day so an hourly job does not bury the history.
CREATE OR REPLACE FUNCTION public.record_scheduled_route_failure(_job_name text, _reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.cron_job_runs (job_name, status, items_processed, started_at, completed_at, error_message)
  SELECT _job_name, 'failure', 0, now(), now(), _reason
  WHERE NOT EXISTS (
    SELECT 1 FROM public.cron_job_runs
    WHERE job_name = _job_name
      AND status = 'failure'
      AND error_message = _reason
      AND started_at > now() - interval '23 hours'
  );
EXCEPTION
  -- Reporting a problem must never be the thing that breaks the scheduler.
  WHEN OTHERS THEN
    RAISE NOTICE 'record_scheduled_route_failure(%) failed: %', _job_name, SQLERRM;
END;
$$;

CREATE OR REPLACE FUNCTION public.trigger_scheduled_route(_job_name text, _path text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_base_url text;
  v_token text;
  v_reason text;
BEGIN
  IF _path IS NULL OR _path !~ '^/api/public/cron/[a-z0-9-]+$' THEN
    v_reason := format('Refused: %L is not a cron route.', _path);
    RAISE NOTICE 'trigger_scheduled_route(%): %', _job_name, v_reason;
    PERFORM public.record_scheduled_route_failure(_job_name, v_reason);
    RETURN;
  END IF;

  SELECT value INTO v_base_url FROM public.app_config WHERE key = 'app_base_url';
  IF v_base_url IS NULL THEN
    v_reason := 'Not sent: app_base_url is not configured in app_config, so the schedule cannot reach the app.';
    RAISE NOTICE 'trigger_scheduled_route(%): %', _job_name, v_reason;
    PERFORM public.record_scheduled_route_failure(_job_name, v_reason);
    RETURN;
  END IF;

  SELECT token INTO v_token FROM public.cron_secrets WHERE name = _job_name;
  IF v_token IS NULL THEN
    v_reason := format('Not sent: there is no cron_secrets token for %L.', _job_name);
    RAISE NOTICE 'trigger_scheduled_route(%): %', _job_name, v_reason;
    PERFORM public.record_scheduled_route_failure(_job_name, v_reason);
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := v_base_url || _path,
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_token, 'Content-Type', 'application/json'),
    body := '{}'::jsonb
  );
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'trigger_scheduled_route(%) failed: %', _job_name, SQLERRM;
    PERFORM public.record_scheduled_route_failure(_job_name, format('Request could not be queued: %s', SQLERRM));
END;
$$;

-- Same privileges as the rest of the scheduler machinery (see 0056): the service role only.
REVOKE EXECUTE ON FUNCTION public.record_scheduled_route_failure(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_scheduled_route_failure(text, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.trigger_scheduled_route(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_scheduled_route(text, text) TO service_role;
