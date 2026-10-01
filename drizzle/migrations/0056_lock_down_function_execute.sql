-- 0056_lock_down_function_execute.sql
--
-- Audit finding N7, and the real state of F10 / migration 0030.
--
-- Postgres grants EXECUTE on every new function to PUBLIC, and anon inherits it. 0030 ran
-- `REVOKE EXECUTE ... FROM anon` on eight helpers; that removes only anon's explicit entry, so all
-- of them stayed callable by anonymous users (`=X` is still in each proacl). 28 SECURITY DEFINER
-- functions in this schema were callable through /rest/v1/rpc without signing in.
--
-- The dangerous one is trigger_scheduled_route(), which builds `app_base_url || _path` and sends the
-- job's cron bearer token in that request. With a path such as `@attacker.example/x` the URL's host
-- becomes the attacker's (`https://app@attacker.example/x`), so an anonymous caller could have the
-- database deliver the token, which authenticates every cron endpoint, to a server of their choice.
-- It is armed as soon as ops sets app_config.app_base_url, so this migration must be applied first.
--
-- 1. The function only ever needs to reach the cron routes; refuse any other path.
CREATE OR REPLACE FUNCTION public.trigger_scheduled_route(_job_name text, _path text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_base_url text;
  v_token text;
BEGIN
  IF _path IS NULL OR _path !~ '^/api/public/cron/[a-z0-9-]+$' THEN
    RAISE NOTICE 'trigger_scheduled_route(%): refusing path %, which is not a cron route', _job_name, _path;
    RETURN;
  END IF;

  SELECT value INTO v_base_url FROM public.app_config WHERE key = 'app_base_url';
  IF v_base_url IS NULL THEN
    RAISE NOTICE 'trigger_scheduled_route(%): app_base_url not configured, skipping', _job_name;
    RETURN;
  END IF;

  SELECT token INTO v_token FROM public.cron_secrets WHERE name = _job_name;
  IF v_token IS NULL THEN
    RAISE NOTICE 'trigger_scheduled_route(%): no cron_secrets token, skipping', _job_name;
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
END;
$$;

-- 2. Every function in public: take EXECUTE away from PUBLIC and anon (so the revoke really bites),
--    keep it for the signed-in role, whose row policies call these helpers, and for the service role.
--    The two maintenance functions are for the scheduler and the service role only.
DO $$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proname
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind = 'f'
      -- Functions that belong to an extension (btree_gist installs ~200 into public) are the platform's,
      -- not the application's: on a hosted database they are owned by a superuser this role cannot revoke
      -- from, and they are not part of the application's surface.
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e'
      )
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig);
    IF f.proname IN ('trigger_scheduled_route', 'purge_stale_bulk_uploads') THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM authenticated', f.sig);
    ELSE
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig);
    END IF;
  END LOOP;
END
$$;

-- 3. The sign-in page asks, before anyone is signed in, whether sign-up is open.
GRANT EXECUTE ON FUNCTION public.signup_open() TO anon;

-- 4. Functions created later by this role are not callable by anonymous users unless granted.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon;
