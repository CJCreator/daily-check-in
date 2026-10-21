-- Public demo requests from the landing page. Rows are written only by the
-- server-side service role; there is intentionally no anon/authenticated
-- policy or grant.

CREATE TABLE IF NOT EXISTS public.demo_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  work_email text NOT NULL,
  company text NOT NULL,
  team_size text,
  message text,
  source text NOT NULL DEFAULT 'landing',
  ip_hash text,
  status text NOT NULL DEFAULT 'new',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT demo_requests_name_length
    CHECK (char_length(name) BETWEEN 2 AND 120),
  CONSTRAINT demo_requests_email_length
    CHECK (char_length(work_email) BETWEEN 3 AND 254),
  CONSTRAINT demo_requests_company_length
    CHECK (char_length(company) BETWEEN 2 AND 160),
  CONSTRAINT demo_requests_team_size_length
    CHECK (team_size IS NULL OR char_length(team_size) <= 40),
  CONSTRAINT demo_requests_message_length
    CHECK (message IS NULL OR char_length(message) <= 1200),
  CONSTRAINT demo_requests_ip_hash_length
    CHECK (ip_hash IS NULL OR char_length(ip_hash) = 64),
  CONSTRAINT demo_requests_status_check
    CHECK (status IN ('new', 'contacted', 'qualified', 'closed'))
);

ALTER TABLE public.demo_requests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.demo_requests FROM PUBLIC;
REVOKE ALL ON TABLE public.demo_requests FROM anon;
REVOKE ALL ON TABLE public.demo_requests FROM authenticated;

GRANT SELECT, INSERT, UPDATE ON TABLE public.demo_requests TO service_role;

CREATE INDEX IF NOT EXISTS demo_requests_created_at_idx
  ON public.demo_requests (created_at DESC);

CREATE INDEX IF NOT EXISTS demo_requests_ip_hash_created_at_idx
  ON public.demo_requests (ip_hash, created_at DESC)
  WHERE ip_hash IS NOT NULL;

COMMENT ON TABLE public.demo_requests IS
  'Landing-page demo requests. Service-role only; no client RLS policies.';
