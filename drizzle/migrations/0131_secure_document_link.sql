-- 0131: Secure Document Link, Notice Buyout approval, and the unused settlement status 'approved'
-- (CONTEXT.md: Secure Document Link, Notice Buyout).
--
-- 1. secure_document_links  one row per one-time link HR issues so a former employee can download
--    their own payslips, Form 16 and letters after the Alumni Vault window. Only the SHA-256 hash
--    of the token is stored. A link is scoped to one employee and an explicit list of documents,
--    expires (at most 30 days after issue), can be revoked, and is used up by the first successful
--    download (consumed_at, set by a conditional update so only one request can win).
--    Reads and writes go only through server code using the service role, after an HR permission
--    check (issue, revoke) or a token check (the public download page). RLS is enabled with no
--    policies and browser roles hold no privileges, so a signed-in browser sees nothing.
--
-- 2. Notice Buyout approval line on fnf_settlements: who approved, when, why and the amount
--    approved. A settlement that recovers a Notice Buyout (notice_recovery_amount > 0 and not
--    waived) can't move to 'settled' unless the approval is recorded for the current amount.
--    The guard is a trigger, so it holds whichever code path finalises (including an RPC).
--    APPLY ORDER: apply this only once the Notice Buyout approval control is live in the app;
--    otherwise settlements with a Notice Buyout can't be finalised until someone approves it.
--
-- 3. The settlement status 'approved' was allowed by the CHECK (0019) but nothing ever wrote or
--    read it; the two-person prepare/confirm (0084) is the approval step. It is removed from the
--    CHECK, but only when no row holds it (otherwise a notice is raised and the CHECK is left as is).
--
-- Before this runs: issuing a link is refused with a plain message, a link page shows the generic
-- "This link has expired or was already used", and recording a Notice Buyout approval is refused
-- with a plain message. Finalisation is unchanged.
--
-- Rollback:
--   DROP TABLE IF EXISTS public.secure_document_links;
--   DROP FUNCTION IF EXISTS public.guard_secure_document_link();
--   DROP TRIGGER IF EXISTS trg_fnf_settlements_notice_buyout ON public.fnf_settlements;
--   DROP FUNCTION IF EXISTS public.guard_fnf_notice_buyout();
--   ALTER TABLE public.fnf_settlements
--     DROP COLUMN IF EXISTS notice_buyout_approved_by,
--     DROP COLUMN IF EXISTS notice_buyout_approved_at,
--     DROP COLUMN IF EXISTS notice_buyout_reason,
--     DROP COLUMN IF EXISTS notice_buyout_approved_amount;
--   ALTER TABLE public.fnf_settlements DROP CONSTRAINT IF EXISTS fnf_settlements_status_values;
--   ALTER TABLE public.fnf_settlements ADD CONSTRAINT fnf_settlements_status_check
--     CHECK (status IN ('draft', 'approved', 'settled'));

-- ---------------------------------------------------------------------------------------------
-- 1. Secure Document Link
-- ---------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.secure_document_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  documents jsonb NOT NULL,
  -- auth.users ids of the people involved.
  issued_by uuid NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid,
  revoke_reason text,
  CONSTRAINT secure_document_links_token_hash_format CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT secure_document_links_documents_list CHECK (
    jsonb_typeof(documents) = 'array'
    AND jsonb_array_length(documents) BETWEEN 1 AND 50
  ),
  CONSTRAINT secure_document_links_expiry CHECK (
    expires_at > issued_at AND expires_at <= issued_at + interval '30 days'
  ),
  CONSTRAINT secure_document_links_revoke_fields CHECK (
    (revoked_at IS NULL AND revoked_by IS NULL AND revoke_reason IS NULL)
    OR (revoked_at IS NOT NULL AND revoked_by IS NOT NULL)
  ),
  CONSTRAINT secure_document_links_reason_length CHECK (
    revoke_reason IS NULL OR length(revoke_reason) <= 500
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS secure_document_links_token_hash_key
  ON public.secure_document_links (token_hash);
CREATE INDEX IF NOT EXISTS secure_document_links_employee_idx
  ON public.secure_document_links (employee_id, issued_at DESC);

-- What a link is for never changes after it is issued. Only consumed_at and the revoke fields move.
CREATE OR REPLACE FUNCTION public.guard_secure_document_link()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.employee_id IS DISTINCT FROM OLD.employee_id
    OR NEW.token_hash IS DISTINCT FROM OLD.token_hash
    OR NEW.documents IS DISTINCT FROM OLD.documents
    OR NEW.issued_by IS DISTINCT FROM OLD.issued_by
    OR NEW.issued_at IS DISTINCT FROM OLD.issued_at
    OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'The details of a document link cannot be edited. Revoke it and issue a new one.';
  END IF;
  -- A used link can't be revoked, and a revoked link can't be used.
  IF OLD.consumed_at IS NOT NULL AND NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL THEN
    RAISE EXCEPTION 'This document link was already used, so it cannot be revoked.';
  END IF;
  IF OLD.revoked_at IS NOT NULL AND NEW.consumed_at IS NOT NULL AND OLD.consumed_at IS NULL THEN
    RAISE EXCEPTION 'This document link was revoked.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS secure_document_links_guard ON public.secure_document_links;
CREATE TRIGGER secure_document_links_guard
  BEFORE UPDATE ON public.secure_document_links
  FOR EACH ROW EXECUTE FUNCTION public.guard_secure_document_link();

ALTER TABLE public.secure_document_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.secure_document_links FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.secure_document_links TO service_role;
REVOKE EXECUTE ON FUNCTION public.guard_secure_document_link() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- 2. Notice Buyout approval line
-- ---------------------------------------------------------------------------------------------

ALTER TABLE public.fnf_settlements
  ADD COLUMN IF NOT EXISTS notice_buyout_approved_by uuid,
  ADD COLUMN IF NOT EXISTS notice_buyout_approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS notice_buyout_reason text,
  ADD COLUMN IF NOT EXISTS notice_buyout_approved_amount numeric(14, 2);

COMMENT ON COLUMN public.fnf_settlements.notice_buyout_approved_by IS
  'auth.users id of the person who approved the Notice Buyout.';
COMMENT ON COLUMN public.fnf_settlements.notice_buyout_approved_amount IS
  'The Notice Buyout amount that was approved. A different notice_recovery_amount needs a new approval.';

CREATE OR REPLACE FUNCTION public.guard_fnf_notice_buyout()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'settled' AND OLD.status IS DISTINCT FROM 'settled'
     AND COALESCE(NEW.notice_recovery_amount, 0) > 0
     AND NOT COALESCE(NEW.notice_waived, false) THEN
    IF NEW.notice_buyout_approved_at IS NULL OR NEW.notice_buyout_approved_by IS NULL THEN
      RAISE EXCEPTION 'This settlement recovers a Notice Buyout, which needs an approval (who approved, when and why) before it can be finalised.';
    END IF;
    IF NEW.notice_buyout_approved_amount IS DISTINCT FROM NEW.notice_recovery_amount THEN
      RAISE EXCEPTION 'The Notice Buyout amount changed after it was approved. Approve the new amount before finalising.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fnf_settlements_notice_buyout ON public.fnf_settlements;
CREATE TRIGGER trg_fnf_settlements_notice_buyout
  BEFORE UPDATE ON public.fnf_settlements
  FOR EACH ROW EXECUTE FUNCTION public.guard_fnf_notice_buyout();

REVOKE EXECUTE ON FUNCTION public.guard_fnf_notice_buyout() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- 3. Remove the unused settlement status 'approved'
-- ---------------------------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.fnf_settlements WHERE status = 'approved') THEN
    RAISE NOTICE 'fnf_settlements has rows with status approved; the status CHECK was left unchanged. Review those rows, then re-run this block.';
  ELSE
    ALTER TABLE public.fnf_settlements DROP CONSTRAINT IF EXISTS fnf_settlements_status_check;
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conname = 'fnf_settlements_status_values'
         AND conrelid = 'public.fnf_settlements'::regclass
    ) THEN
      ALTER TABLE public.fnf_settlements
        ADD CONSTRAINT fnf_settlements_status_values CHECK (status IN ('draft', 'settled'));
    END IF;
  END IF;
END
$$;
