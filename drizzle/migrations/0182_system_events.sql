-- 0182: keep a record of notices that could not be saved or sent.
--
-- What: system_events holds one row for each in-app notice that failed to save and each Zoho Cliq
--       post that failed. System health lists them.
-- Why:  the app tried to write these to audit_logs with a column that does not exist, so every
--       record was lost.
-- Rows hold a fixed kind, the notice type and an error code only: no names or message text.
-- The server writes and reads it with the service role. RLS is on with no policies, and browser
-- roles hold no privileges. Before this file is applied the app only logs the failure.
-- Re-running this file is a no-op.
--
-- Rollback:
--   DROP TABLE IF EXISTS public.system_events;

CREATE TABLE IF NOT EXISTS public.system_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL,
  detail text NOT NULL,
  item_count integer NOT NULL DEFAULT 1,
  CONSTRAINT system_events_kind CHECK (kind IN ('notice_not_saved', 'cliq_not_sent')),
  CONSTRAINT system_events_detail_length CHECK (char_length(detail) <= 200)
);

CREATE INDEX IF NOT EXISTS system_events_created_idx
  ON public.system_events (created_at DESC);

ALTER TABLE public.system_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.system_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.system_events TO service_role;
