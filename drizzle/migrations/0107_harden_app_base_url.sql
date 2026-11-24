-- 0107: Enforce domain and scheme allowlist on app_config.app_base_url (Ticket 23 / SEC-03)
-- When key = 'app_base_url', value must match HTTPS scheme or loopback HTTP.
ALTER TABLE public.app_config
  ADD CONSTRAINT app_config_app_base_url_check
  CHECK (
    key != 'app_base_url'
    OR value ~ '^https://[a-zA-Z0-9.-]+(:[0-9]+)?(/.*)?$'
    OR value ~ '^http://(localhost|127\.0\.0\.1)(:[0-9]+)?(/.*)?$'
  ) NOT VALID;

ALTER TABLE public.app_config VALIDATE CONSTRAINT app_config_app_base_url_check;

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

  IF v_base_url !~ '^https://' AND v_base_url !~ '^http://(localhost|127\.0\.0\.1)' THEN
    v_reason := format('Refused: app_base_url %L is not an allowed https:// or loopback URL.', v_base_url);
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
    url := rtrim(v_base_url, '/') || _path,
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || v_token,
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb
  );
EXCEPTION
  WHEN OTHERS THEN
    v_reason := format('net.http_post failed: %s (%s)', SQLERRM, SQLSTATE);
    RAISE NOTICE 'trigger_scheduled_route(%): %', _job_name, v_reason;
    PERFORM public.record_scheduled_route_failure(_job_name, v_reason);
END;
$$;
