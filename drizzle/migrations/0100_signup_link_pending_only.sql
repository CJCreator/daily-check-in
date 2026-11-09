-- REM-013 (findings DB-02, DB-19): narrow the sign-up linking in handle_new_user() and make
-- employee e-mail unique (case-insensitive).
--
-- DB-02: the post-bootstrap branch re-pointed employees.user_id for ANY row whose e-mail matched
-- the new auth user, including rows already linked to another auth user. A sign-up could take over
-- or lock out a real employee before e-mail confirmation. The branch is removed. A sign-up now
-- links only a PENDING, UNLINKED employee row, and only with `user_id IS NULL` in the UPDATE too.
--
-- DB-19: employees.email had no unique index, so the e-mail match picked an arbitrary row.
-- The unique index on lower(email) makes the match deterministic.
--
-- Bootstrap (empty user_roles) is unchanged.
--
-- Preflight: if duplicate e-mails already exist, this migration stops with a clear message. It does
-- not delete or rewrite any row. Resolve the duplicates by hand, then re-run the migration.

DO $$
DECLARE
  v_duplicates integer;
BEGIN
  SELECT count(*) INTO v_duplicates
  FROM (
    SELECT 1
    FROM public.employees
    GROUP BY lower(email)
    HAVING count(*) > 1
  ) AS dup;

  IF v_duplicates > 0 THEN
    RAISE EXCEPTION
      'Migration 0100 aborted: % e-mail address(es) appear on more than one employee row (case-insensitive). No rows were changed. Find them with: SELECT lower(email), count(*) FROM public.employees GROUP BY 1 HAVING count(*) > 1; resolve them by hand, then re-run.',
      v_duplicates;
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_has_roles boolean;
  v_existing uuid;
BEGIN
  SELECT EXISTS (SELECT 1 FROM public.user_roles) INTO v_has_roles;

  IF NOT v_has_roles THEN
    SELECT id INTO v_existing
    FROM public.employees
    WHERE user_id IS NULL AND lower(email) = lower(NEW.email)
    LIMIT 1;

    IF v_existing IS NOT NULL THEN
      UPDATE public.employees
      SET user_id = NEW.id, status = 'active', first_login_at = now()
      WHERE id = v_existing AND user_id IS NULL;
    ELSE
      INSERT INTO public.employees (user_id, name, email, status)
      VALUES (
        NEW.id,
        COALESCE(NEW.raw_user_meta_data ->> 'name', split_part(NEW.email, '@', 1)),
        NEW.email,
        'active'
      )
      ON CONFLICT (user_id) DO NOTHING;
    END IF;

    INSERT INTO public.user_roles (user_id, role)
    VALUES (NEW.id, 'hr_admin'::public.app_role)
    ON CONFLICT DO NOTHING;

    RETURN NEW;
  END IF;

  -- Pending onboarding account awaiting first login. Only an unlinked row can be claimed.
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

  RAISE EXCEPTION 'Sign-ups are closed. Ask your administrator to create your account.';
END;
$function$;

CREATE UNIQUE INDEX IF NOT EXISTS employees_email_lower_key
  ON public.employees (lower(email));
