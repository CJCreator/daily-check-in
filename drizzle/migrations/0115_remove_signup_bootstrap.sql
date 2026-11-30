-- -----------------------------------------------------------------------------
-- 0115. No open sign-up and no first-user HR bootstrap (ISS-17, REQ-008 AC-7).
--
-- Until now, while public.user_roles was empty, handle_new_user() turned the first auth user
-- into an HR admin (and created an employee row for them when none matched), and signup_open()
-- told the sign-in page to offer "Create the admin account". On a fresh or emptied database
-- anyone who reached /auth first owned the organisation.
--
-- 1. handle_new_user(): the bootstrap branch is gone. Every new auth user, the first one
--    included, is treated the same way. It keeps the REM-013 rules of 0100: only a PENDING,
--    UNLINKED employee row with the same email (case-insensitive) is claimed, and a row linked
--    to another auth user is never re-pointed. A login whose employee row already carries its
--    auth id (seeded or administratively provisioned) is accepted unchanged. No role is ever
--    granted here. Anyone else is refused with "Sign-ups are closed". The first admin of a fresh
--    environment is created with scripts/grant-admin.ts (docs/runbooks/admin-recovery.md).
--
-- 2. signup_open(): always false. The function and its EXECUTE grants (anon, authenticated)
--    stay, so a browser still running an older bundle gets "closed" instead of an error.
--    It reads no table any more, so it no longer needs SECURITY DEFINER.
--
-- Rollback: re-run the two CREATE OR REPLACE FUNCTION statements from
-- 0100_signup_link_pending_only.sql (handle_new_user) and
-- 0002_closed_signup_and_onboarding.sql (signup_open, the SELECT NOT EXISTS body with
-- STABLE SECURITY DEFINER). CREATE OR REPLACE keeps the trigger on auth.users and the
-- existing grants, so nothing else needs restoring.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_existing uuid;
BEGIN
  -- Pending onboarding account awaiting first login. Only an unlinked row can be claimed
  -- (REM-013 / DB-02, migration 0100: never re-point a row linked to another auth user).
  SELECT id INTO v_existing
  FROM public.employees
  WHERE user_id IS NULL
    AND status = 'pending'
    AND lower(email) = lower(NEW.email)
  LIMIT 1;

  IF v_existing IS NOT NULL THEN
    UPDATE public.employees
    SET user_id = NEW.id
    WHERE id = v_existing AND user_id IS NULL;
    RETURN NEW;
  END IF;

  -- Employee record already provisioned for exactly this auth id (administrative or seeded
  -- account). Nothing is re-pointed.
  IF EXISTS (SELECT 1 FROM public.employees WHERE user_id = NEW.id) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Sign-ups are closed. Ask your administrator to create your account.';
END;
$function$;

CREATE OR REPLACE FUNCTION public.signup_open()
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT false;
$$;
