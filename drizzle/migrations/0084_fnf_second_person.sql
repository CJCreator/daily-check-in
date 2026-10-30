-- 0084: F&F settlement second-person confirm (spec 5.4, D11; WP 4.6, row 4.6).
--
-- Settling a full and final payment needs two people, the same as payroll publish (0082):
--   draft, prepared     records prepared_by_user_id = auth.uid(). Status stays 'draft'. Nothing locks.
--   draft -> settled    records confirmed_by_user_id = auth.uid(). The confirmer must hold
--                       fnf.settle and must differ from prepared_by_user_id.
-- The ids come from the session, never from the client: the trigger overwrites whatever is sent.
-- The browser role already has UPDATE on fnf_settlements (0021) under the fnf.settle policy, so no
-- RPC is needed. The trigger is the check. Server code that runs without a signed-in user (the
-- service role) is still refused unless it passes a recorded preparer and a different confirmer.

ALTER TABLE public.fnf_settlements
  ADD COLUMN IF NOT EXISTS prepared_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS confirmed_by_user_id uuid;

CREATE OR REPLACE FUNCTION public.guard_fnf_settlement_second_person()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.prepared_by_user_id := NULL;
    NEW.confirmed_by_user_id := NULL;
    IF NEW.status = 'settled' AND v_uid IS NOT NULL THEN
      RAISE EXCEPTION 'A full and final settlement must be prepared first, then confirmed by a different user.';
    END IF;
    RETURN NEW;
  END IF;

  -- Settled records are locked by check_fnf_settlement_lock (0019). Refuse here too, so the
  -- message is the same whichever trigger runs first.
  IF OLD.status = 'settled' THEN
    RAISE EXCEPTION 'Settled F&F separation records are permanently locked and cannot be modified or deleted.';
  END IF;

  IF NEW.status = 'settled' THEN
    IF v_uid IS NULL THEN
      -- No signed-in user (service role). Still require a recorded preparer and a different confirmer.
      IF OLD.prepared_by_user_id IS NULL
         OR NEW.confirmed_by_user_id IS NULL
         OR NEW.confirmed_by_user_id = OLD.prepared_by_user_id THEN
        RAISE EXCEPTION 'Confirming a full and final settlement needs a different signed-in HR or Admin user.';
      END IF;
      RETURN NEW;
    END IF;
    IF NOT public.has_org_permission('fnf.settle') THEN
      RAISE EXCEPTION 'Only HR / Admin can settle full and final payments.';
    END IF;
    IF OLD.prepared_by_user_id IS NULL THEN
      RAISE EXCEPTION 'This settlement has no recorded preparer. Prepare it again before confirming.';
    END IF;
    IF v_uid = OLD.prepared_by_user_id THEN
      RAISE EXCEPTION 'The person who prepared this settlement cannot confirm it. A different HR or Admin user must confirm.';
    END IF;
    NEW.confirmed_by_user_id := v_uid;
    RETURN NEW;
  END IF;

  -- Not settling: the confirmer is never recorded yet.
  NEW.confirmed_by_user_id := NULL;

  -- Preparing: a set preparer is stamped from the session. Clearing it (NULL) is allowed, and
  -- the server clears it whenever the figures change so a stale preparation cannot be confirmed.
  IF NEW.prepared_by_user_id IS NOT NULL
     AND NEW.prepared_by_user_id IS DISTINCT FROM OLD.prepared_by_user_id THEN
    IF v_uid IS NOT NULL THEN
      IF NOT public.has_org_permission('fnf.settle') THEN
        RAISE EXCEPTION 'Only HR / Admin can prepare full and final settlements.';
      END IF;
      NEW.prepared_by_user_id := v_uid;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fnf_settlements_second_person ON public.fnf_settlements;
CREATE TRIGGER trg_fnf_settlements_second_person
  BEFORE INSERT OR UPDATE ON public.fnf_settlements
  FOR EACH ROW EXECUTE FUNCTION public.guard_fnf_settlement_second_person();
