-- 0146: Two-Step Sign-In recovery. Backup codes, and an HR reset.
--
-- mfa_backup_codes      Ten one-time backup codes per person, made when they set up
--                       Two-Step Sign-In. Only a hash of each code is stored, never the code.
--                       used_at is set when a code is spent. A new set replaces the old one.
-- mfa_recovery_events   Append-only history: codes made, a code used, a wrong code, an HR reset.
--                       The server counts recent wrong codes here to slow down guessing, so the
--                       limit holds across every server instance.
--
-- Both tables are for the server only (service role). RLS is on, there are no policies, and
-- browser roles hold no privileges, so a signed-in browser can't read a hash or the history.
-- Every write goes through src/lib/mfa-recovery.functions.ts. That code also writes the
-- matching audit_logs rows.
--
-- The app code shipped with this works before and after this file is applied. Before it, every
-- backup-code and reset action says the feature is not switched on yet and changes nothing.
-- Re-running this file is a no-op.
--
-- Rollback:
--   DROP TABLE IF EXISTS public.mfa_recovery_events;
--   DROP TABLE IF EXISTS public.mfa_backup_codes;
--   DROP FUNCTION IF EXISTS public.guard_mfa_recovery_event();

-- 1. Backup codes (hashes only) ---------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mfa_backup_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  -- "sha256$<64 hex>" of a per-user salted code. See hashBackupCode in mfa-recovery.server.ts.
  code_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz,
  CONSTRAINT mfa_backup_codes_hash_format CHECK (code_hash ~ '^sha256\$[0-9a-f]{64}$'),
  CONSTRAINT mfa_backup_codes_unique_hash UNIQUE (user_id, code_hash)
);

CREATE INDEX IF NOT EXISTS mfa_backup_codes_user_idx
  ON public.mfa_backup_codes (user_id);

ALTER TABLE public.mfa_backup_codes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.mfa_backup_codes FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.mfa_backup_codes TO service_role;

-- 2. Recovery history (append-only) -------------------------------------------------
-- No foreign key on user_id, so the history outlives the login, as audit_logs does.
CREATE TABLE IF NOT EXISTS public.mfa_recovery_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  actor_user_id uuid,
  event text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT mfa_recovery_events_event CHECK (
    event IN ('codes_generated', 'code_redeemed', 'code_failed', 'reset_by_admin')
  )
);

CREATE INDEX IF NOT EXISTS mfa_recovery_events_user_idx
  ON public.mfa_recovery_events (user_id, event, created_at DESC);

ALTER TABLE public.mfa_recovery_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.mfa_recovery_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mfa_recovery_events FROM service_role;
GRANT SELECT, INSERT ON public.mfa_recovery_events TO service_role;

CREATE OR REPLACE FUNCTION public.guard_mfa_recovery_event()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'Two-step sign-in recovery history is append-only.';
END;
$$;

DROP TRIGGER IF EXISTS guard_mfa_recovery_event ON public.mfa_recovery_events;
CREATE TRIGGER guard_mfa_recovery_event
  BEFORE UPDATE OR DELETE ON public.mfa_recovery_events
  FOR EACH ROW EXECUTE FUNCTION public.guard_mfa_recovery_event();

-- TRUNCATE skips row triggers, and Supabase's default privileges may give service_role every
-- right on a new table. Same guard as audit_logs (0080).
DROP TRIGGER IF EXISTS guard_mfa_recovery_event_truncate ON public.mfa_recovery_events;
CREATE TRIGGER guard_mfa_recovery_event_truncate
  BEFORE TRUNCATE ON public.mfa_recovery_events
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_mfa_recovery_event();

REVOKE EXECUTE ON FUNCTION public.guard_mfa_recovery_event() FROM PUBLIC, anon, authenticated;
