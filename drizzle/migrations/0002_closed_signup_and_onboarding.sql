-- Account status on employees: pending first login vs active
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS first_login_at timestamptz;

-- Is public self-signup still open? Only until the very first account exists.
CREATE OR REPLACE FUNCTION public.signup_open()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.user_roles);
$$;

GRANT EXECUTE ON FUNCTION public.signup_open() TO anon, authenticated;

-- Flip an onboarded employee to active on their first sign-in
CREATE OR REPLACE FUNCTION public.mark_first_login()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.employees
  SET status = 'active', first_login_at = now()
  WHERE user_id = auth.uid() AND status = 'pending';
$$;

GRANT EXECUTE ON FUNCTION public.mark_first_login() TO authenticated;

-- First account bootstraps as hr_admin; after that only admin-onboarded
-- (pre-created, pending) employee rows may become logins.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
      WHERE id = v_existing;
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

  SELECT id INTO v_existing
  FROM public.employees
  WHERE user_id IS NULL
    AND status = 'pending'
    AND lower(email) = lower(NEW.email)
  LIMIT 1;

  IF v_existing IS NULL THEN
    RAISE EXCEPTION 'Sign-ups are closed. Ask your administrator to create your account.';
  END IF;

  UPDATE public.employees SET user_id = NEW.id WHERE id = v_existing;

  RETURN NEW;
END;
$$;