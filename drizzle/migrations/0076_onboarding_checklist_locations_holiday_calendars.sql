CREATE TABLE IF NOT EXISTS public.onboarding_settings (
  id boolean PRIMARY KEY DEFAULT true,
  probation_months integer NOT NULL DEFAULT 6,
  review_reminder_days integer NOT NULL DEFAULT 7,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT onboarding_settings_singleton CHECK (id),
  CONSTRAINT onboarding_settings_months CHECK (probation_months BETWEEN 0 AND 24),
  CONSTRAINT onboarding_settings_reminder CHECK (review_reminder_days BETWEEN 0 AND 60)
);

CREATE TABLE IF NOT EXISTS public.onboarding_task_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL,
  title text NOT NULL,
  description text,
  category text NOT NULL,
  owner text NOT NULL,
  due_offset_days integer NOT NULL DEFAULT 0,
  required boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 100,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT onboarding_task_templates_key_format CHECK (key ~ '^[a-z][a-z0-9_]*$'),
  CONSTRAINT onboarding_task_templates_title_not_blank CHECK (length(btrim(title)) > 0),
  CONSTRAINT onboarding_task_templates_category CHECK (
    category IN ('accounts', 'equipment', 'documents', 'induction', 'other')
  ),
  CONSTRAINT onboarding_task_templates_owner CHECK (owner IN ('hr', 'manager', 'employee')),
  CONSTRAINT onboarding_task_templates_offset CHECK (due_offset_days BETWEEN 0 AND 365)
);
CREATE UNIQUE INDEX IF NOT EXISTS onboarding_task_templates_key_unique
  ON public.onboarding_task_templates (key);

CREATE TABLE IF NOT EXISTS public.onboarding_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  template_key text NOT NULL,
  title text NOT NULL,
  category text NOT NULL DEFAULT 'other',
  owner text NOT NULL,
  due_on date NOT NULL,
  required boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'pending',
  completed_by uuid,
  completed_at timestamptz,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT onboarding_tasks_owner CHECK (owner IN ('hr', 'manager', 'employee')),
  CONSTRAINT onboarding_tasks_status CHECK (status IN ('pending', 'done', 'waived')),
  CONSTRAINT onboarding_tasks_title_not_blank CHECK (length(btrim(title)) > 0),
  CONSTRAINT onboarding_tasks_closed_has_time CHECK (
    (status = 'pending') = (completed_at IS NULL)
  ),
  CONSTRAINT onboarding_tasks_note_length CHECK (note IS NULL OR length(note) <= 500)
);
CREATE UNIQUE INDEX IF NOT EXISTS onboarding_tasks_employee_template_unique
  ON public.onboarding_tasks (employee_id, template_key);
CREATE INDEX IF NOT EXISTS onboarding_tasks_open_idx
  ON public.onboarding_tasks (due_on) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS public.probation_review_notices (
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  window_days integer NOT NULL CHECK (window_days >= 0),
  probation_end_date date NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (employee_id, window_days, probation_end_date)
);

CREATE TABLE IF NOT EXISTS public.onboarding_task_reminders (
  task_id uuid NOT NULL REFERENCES public.onboarding_tasks(id) ON DELETE CASCADE,
  reminded_on date NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (task_id, reminded_on)
);

ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS probation_end_date date,
  ADD COLUMN IF NOT EXISTS probation_status text NOT NULL DEFAULT 'confirmed',
  ADD COLUMN IF NOT EXISTS probation_confirmed_on date;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'employees_probation_status_check'
  ) THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT employees_probation_status_check
      CHECK (probation_status IN ('on_probation', 'confirmed', 'extended'));
  END IF;
END $$;

GRANT SELECT (probation_end_date, probation_status, probation_confirmed_on)
  ON public.employees TO authenticated;

ALTER TABLE public.onboarding_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.onboarding_task_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.onboarding_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.probation_review_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.onboarding_task_reminders ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.onboarding_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.onboarding_task_templates FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.onboarding_tasks FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.probation_review_notices FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.onboarding_task_reminders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.onboarding_settings TO authenticated;
GRANT SELECT ON public.onboarding_task_templates TO authenticated;
GRANT SELECT ON public.onboarding_tasks TO authenticated;
GRANT ALL ON public.onboarding_settings TO service_role;
GRANT ALL ON public.onboarding_task_templates TO service_role;
GRANT ALL ON public.onboarding_tasks TO service_role;
GRANT ALL ON public.probation_review_notices TO service_role;
GRANT ALL ON public.onboarding_task_reminders TO service_role;

DROP POLICY IF EXISTS "onboarding settings readable by hr" ON public.onboarding_settings;
CREATE POLICY "onboarding settings readable by hr" ON public.onboarding_settings
  FOR SELECT TO authenticated
  USING (public.has_org_permission('policies.manage') OR public.has_org_permission('people.edit'));

DROP POLICY IF EXISTS "onboarding templates readable by hr" ON public.onboarding_task_templates;
CREATE POLICY "onboarding templates readable by hr" ON public.onboarding_task_templates
  FOR SELECT TO authenticated
  USING (public.has_org_permission('policies.manage') OR public.has_org_permission('people.edit'));

DROP POLICY IF EXISTS "onboarding tasks readable by their owner" ON public.onboarding_tasks;
CREATE POLICY "onboarding tasks readable by their owner" ON public.onboarding_tasks
  FOR SELECT TO authenticated
  USING (
    employee_id = public.current_employee_id()
    AND public.alumni_access_active(employee_id)
  );

DROP POLICY IF EXISTS "onboarding tasks readable in people scope" ON public.onboarding_tasks;
CREATE POLICY "onboarding tasks readable in people scope" ON public.onboarding_tasks
  FOR SELECT TO authenticated
  USING (public.can('people.view', employee_id));

CREATE TABLE IF NOT EXISTS public.locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  code text NOT NULL,
  city text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT locations_name_not_blank CHECK (length(btrim(name)) > 0),
  CONSTRAINT locations_code_format CHECK (code ~ '^[A-Z0-9_-]{1,20}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS locations_code_uidx ON public.locations (code);
CREATE UNIQUE INDEX IF NOT EXISTS locations_name_uidx ON public.locations (lower(btrim(name)));

ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "locations readable by signed-in users" ON public.locations;
CREATE POLICY "locations readable by signed-in users" ON public.locations
  FOR SELECT TO authenticated
  USING (true);

REVOKE ALL ON public.locations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.locations TO authenticated;
GRANT ALL ON public.locations TO service_role;

INSERT INTO public.locations (name, code, city, state)
VALUES ('Head Office', 'HO', '', '')
ON CONFLICT (code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.guard_location_deactivation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  IF OLD.active AND NOT NEW.active THEN
    SELECT count(*) INTO v_count
    FROM public.employees
    WHERE location_id = OLD.id AND active;
    IF v_count > 0 THEN
      RAISE EXCEPTION 'Cannot deactivate location % because % active employee(s) are assigned to it. Move them first.', OLD.name, v_count
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.guard_location_deactivation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS locations_guard_deactivation ON public.locations;
CREATE TRIGGER locations_guard_deactivation
  BEFORE UPDATE OF active ON public.locations
  FOR EACH ROW EXECUTE FUNCTION public.guard_location_deactivation();

ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS location_id uuid REFERENCES public.locations (id) ON DELETE RESTRICT;

UPDATE public.employees
SET location_id = (SELECT id FROM public.locations WHERE code = 'HO')
WHERE location_id IS NULL;

CREATE OR REPLACE FUNCTION public.default_location_id()
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT id FROM public.locations ORDER BY (code = 'HO') DESC, created_at LIMIT 1
$$;
REVOKE EXECUTE ON FUNCTION public.default_location_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.default_location_id() TO service_role;

ALTER TABLE public.employees ALTER COLUMN location_id SET DEFAULT public.default_location_id();

ALTER TABLE public.employees ALTER COLUMN location_id SET NOT NULL;
CREATE INDEX IF NOT EXISTS employees_location_idx ON public.employees (location_id);

GRANT SELECT (location_id) ON public.employees TO authenticated;

ALTER TABLE public.company_holidays
  ADD COLUMN IF NOT EXISTS location_id uuid REFERENCES public.locations (id) ON DELETE RESTRICT;

DO $$
DECLARE
  v_name text;
BEGIN
  FOR v_name IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.company_holidays'::regclass
      AND c.contype = 'u'
      AND array_length(c.conkey, 1) = 1
      AND (SELECT attname FROM pg_attribute
           WHERE attrelid = c.conrelid AND attnum = c.conkey[1]) = 'date'
  LOOP
    EXECUTE format('ALTER TABLE public.company_holidays DROP CONSTRAINT %I', v_name);
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS company_holidays_all_locations_date_uidx
  ON public.company_holidays (date) WHERE location_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS company_holidays_location_date_uidx
  ON public.company_holidays (date, location_id) WHERE location_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS company_holidays_location_idx ON public.company_holidays (location_id);