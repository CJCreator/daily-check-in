-- 0166: attempt limits for requests made without a sign-in.
--
-- What: rate_limit_hits counts attempts per caller and time window; rate_limit_hit() adds one and
-- says whether the caller is still within the limit. Server only. Keys are a hash of the caller's
-- address, never the address. Windows older than a day are deleted as new ones start.
--
-- Why: the count must hold across server instances.
--
-- Undo: DROP FUNCTION IF EXISTS public.rate_limit_hit(text, integer, integer);
--       DROP TABLE IF EXISTS public.rate_limit_hits;

CREATE TABLE IF NOT EXISTS public.rate_limit_hits (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  hits integer NOT NULL DEFAULT 1,
  PRIMARY KEY (key, window_start)
);

ALTER TABLE public.rate_limit_hits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_hits FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.rate_limit_hits TO service_role;

CREATE OR REPLACE FUNCTION public.rate_limit_hit(_key text, _max integer, _window_seconds integer)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_start timestamptz := to_timestamp(floor(extract(epoch FROM now()) / _window_seconds) * _window_seconds);
  v_hits integer;
BEGIN
  INSERT INTO public.rate_limit_hits AS r (key, window_start)
  VALUES (_key, v_start)
  ON CONFLICT (key, window_start) DO UPDATE SET hits = r.hits + 1
  RETURNING r.hits INTO v_hits;
  IF v_hits = 1 THEN
    DELETE FROM public.rate_limit_hits WHERE window_start < now() - interval '1 day';
  END IF;
  RETURN v_hits <= _max;
END;
$$;
REVOKE ALL ON FUNCTION public.rate_limit_hit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rate_limit_hit(text, integer, integer) TO service_role;
