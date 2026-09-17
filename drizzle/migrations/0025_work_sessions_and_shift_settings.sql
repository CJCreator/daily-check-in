-- Flexible shift timings (org default + per-employee override) and daily work sessions.

CREATE TABLE IF NOT EXISTS public.work_shift_settings (
  id integer PRIMARY KEY DEFAULT 1,
  start_time time NOT NULL DEFAULT '09:30',
  end_time time NOT NULL DEFAULT '18:30',
  checkin_grace_minutes integer NOT NULL DEFAULT 30,
  checkout_grace_minutes integer NOT NULL DEFAULT 60,
  max_daily_hours numeric NOT NULL DEFAULT 10,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT work_shift_settings_singleton CHECK (id = 1)
);

INSERT INTO public.work_shift_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

GRANT SELECT ON public.work_shift_settings TO authenticated;
GRANT ALL ON public.work_shift_settings TO service_role;
ALTER TABLE public.work_shift_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Everyone can read shift settings"
  ON public.work_shift_settings FOR SELECT TO authenticated USING (true);
CREATE POLICY "HR admins manage shift settings"
  ON public.work_shift_settings FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS shift_start_time time;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS shift_end_time time;
GRANT SELECT (shift_start_time, shift_end_time) ON public.employees TO authenticated;
GRANT UPDATE (shift_start_time, shift_end_time) ON public.employees TO authenticated;

CREATE TABLE IF NOT EXISTS public.work_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  date date NOT NULL,
  check_in_at timestamptz NOT NULL DEFAULT now(),
  check_out_at timestamptz,
  auto_checked_out boolean NOT NULL DEFAULT false,
  worked_minutes integer,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, date)
);

CREATE INDEX IF NOT EXISTS work_sessions_date_idx ON public.work_sessions (date);

GRANT SELECT, INSERT, UPDATE ON public.work_sessions TO authenticated;
GRANT ALL ON public.work_sessions TO service_role;
ALTER TABLE public.work_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "View own or visible work sessions"
  ON public.work_sessions FOR SELECT TO authenticated
  USING (employee_id = public.current_employee_id() OR public.can_view_employee(employee_id));

CREATE POLICY "Check in for self or managed employee"
  ON public.work_sessions FOR INSERT TO authenticated
  WITH CHECK (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id));

CREATE POLICY "Update own or managed work session"
  ON public.work_sessions FOR UPDATE TO authenticated
  USING (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id))
  WITH CHECK (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id));

CREATE TRIGGER work_sessions_touch_updated_at
  BEFORE UPDATE ON public.work_sessions
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();