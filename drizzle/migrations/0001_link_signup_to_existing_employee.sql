CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_has_admin boolean;
  v_existing uuid;
BEGIN
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE role = 'hr_admin') INTO v_has_admin;

  SELECT id INTO v_existing
  FROM public.employees
  WHERE user_id IS NULL AND lower(email) = lower(NEW.email)
  LIMIT 1;

  IF v_existing IS NOT NULL THEN
    UPDATE public.employees SET user_id = NEW.id WHERE id = v_existing;
  ELSE
    INSERT INTO public.employees (user_id, name, email)
    VALUES (
      NEW.id,
      COALESCE(NEW.raw_user_meta_data ->> 'name', split_part(NEW.email, '@', 1)),
      NEW.email
    )
    ON CONFLICT (user_id) DO NOTHING;
  END IF;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, CASE WHEN v_has_admin THEN 'employee'::public.app_role ELSE 'hr_admin'::public.app_role END)
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;
