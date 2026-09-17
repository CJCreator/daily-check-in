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

  -- Pending onboarding account awaiting first login
  SELECT id INTO v_existing
  FROM public.employees
  WHERE user_id IS NULL
    AND status = 'pending'
    AND lower(email) = lower(NEW.email)
  LIMIT 1;

  IF v_existing IS NOT NULL THEN
    UPDATE public.employees SET user_id = NEW.id WHERE id = v_existing;
    RETURN NEW;
  END IF;

  -- Employee record already provisioned for this auth id (administrative or seeded account)
  IF EXISTS (
    SELECT 1 FROM public.employees
    WHERE user_id = NEW.id OR lower(email) = lower(NEW.email)
  ) THEN
    UPDATE public.employees
    SET user_id = NEW.id
    WHERE lower(email) = lower(NEW.email) AND user_id IS DISTINCT FROM NEW.id;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Sign-ups are closed. Ask your administrator to create your account.';
END;
$function$;