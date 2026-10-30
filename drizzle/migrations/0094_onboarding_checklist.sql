-- 0094: onboarding checklist and probation (WP 6.5).
--
-- onboarding_task_templates  the default checklist HR hands every new hire (accounts, equipment,
--                            documents, induction), each with an owner role and a due offset.
-- onboarding_tasks           one row per hire per template, copied at onboarding so later edits to a
--                            template never rewrite a hire's checklist. Unique per (employee, key).
-- onboarding_settings        one row: default probation length and how many days before the end the
--                            review reminder goes out.
-- probation_review_notices   one row per probation reminder already sent (employee, window, end date).
-- onboarding_task_reminders  one row per overdue-task reminder already sent (task, day).
-- employees.probation_*      probation end date, status and confirmation date.
--
-- Reads: the hire sees their own tasks; people.view in scope (team lead, manager) sees their people's;
-- HR sees all. Templates and settings are readable by HR only. Writes go through server functions with
-- the service role. The browser roles hold no INSERT, UPDATE or DELETE on any of these tables, and
-- the probation columns on employees are outside the column grants of 0055, so only the service role
-- can set them.

-- ------------------------------------------------------------------ settings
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
INSERT INTO public.onboarding_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- ------------------------------------------------------------------ templates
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

INSERT INTO public.onboarding_task_templates
  (key, title, description, category, owner, due_offset_days, required, sort_order) VALUES
  ('email_and_system_accounts', 'Create email and system accounts',
   'Work email and the accounts the role needs.', 'accounts', 'hr', 0, true, 10),
  ('laptop_and_access_card', 'Issue laptop and access card',
   'Hand over the laptop and access card and record them in the asset register.', 'equipment', 'hr', 0, true, 20),
  ('id_proof_upload', 'Upload your ID proof',
   'Upload a copy of a government ID in My Documents.', 'documents', 'employee', 3, true, 30),
  ('bank_details', 'Share your bank details',
   'Give HR your bank account details so salary can be paid.', 'documents', 'employee', 3, true, 40),
  ('induction_meeting', 'Hold the induction meeting',
   'Walk the new hire through the team, tools and first-month goals.', 'induction', 'manager', 1, true, 50),
  ('policy_acknowledgement', 'Read and acknowledge company policies',
   'Read the leave, attendance and conduct policies.', 'induction', 'employee', 7, true, 60),
  ('thirty_day_check_in', '30-day check-in',
   'Review how the first month went with the new hire.', 'induction', 'manager', 30, true, 70)
ON CONFLICT (key) DO NOTHING;

-- ------------------------------------------------------------------ tasks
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

-- ------------------------------------------------------------------ reminders already sent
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

-- ------------------------------------------------------------------ probation on employees
-- Existing people are confirmed; only people onboarded from now on start on probation.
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

-- Reads of employees are column-by-column for the browser roles (0038, 0055, 0095), so the probation
-- columns are granted for SELECT explicitly. They are deliberately not granted for UPDATE.
GRANT SELECT (probation_end_date, probation_status, probation_confirmed_on)
  ON public.employees TO authenticated;

-- ------------------------------------------------------------------ RLS and grants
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

-- people.view in scope: HR (org), a manager (managed teams) or a team lead (their team).
DROP POLICY IF EXISTS "onboarding tasks readable in people scope" ON public.onboarding_tasks;
CREATE POLICY "onboarding tasks readable in people scope" ON public.onboarding_tasks
  FOR SELECT TO authenticated
  USING (public.can('people.view', employee_id));

-- ------------------------------------------------------------------ daily reminders
-- Scheduler for /api/public/cron/probation-review, same pattern as 0057, 0081 and 0090.
-- Inert (a NOTICE, no error) until app_config.app_base_url is set.
INSERT INTO public.cron_secrets (name) VALUES ('probation_review') ON CONFLICT (name) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    -- Daily at 09:00 IST = 03:30 UTC.
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'probation-review-daily') THEN
      PERFORM cron.unschedule('probation-review-daily');
    END IF;
    PERFORM cron.schedule(
      'probation-review-daily',
      '30 3 * * *',
      $job$SELECT public.trigger_scheduled_route('probation_review', '/api/public/cron/probation-review')$job$
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron registration skipped: %', SQLERRM;
END $$;
