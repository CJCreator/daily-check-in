CREATE TABLE IF NOT EXISTS public.work_breaks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.work_sessions(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'break',
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  minutes integer,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT work_breaks_kind_check CHECK (kind IN ('break', 'lunch'))
);

CREATE INDEX IF NOT EXISTS work_breaks_session_idx ON public.work_breaks (session_id);
CREATE INDEX IF NOT EXISTS work_breaks_employee_idx ON public.work_breaks (employee_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.work_breaks TO authenticated;
GRANT ALL ON public.work_breaks TO service_role;
ALTER TABLE public.work_breaks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "View own or visible breaks"
  ON public.work_breaks FOR SELECT TO authenticated
  USING (employee_id = public.current_employee_id() OR public.can_view_employee(employee_id));

CREATE POLICY "Log breaks for self or managed employee"
  ON public.work_breaks FOR INSERT TO authenticated
  WITH CHECK (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id));

CREATE POLICY "Update own or managed breaks"
  ON public.work_breaks FOR UPDATE TO authenticated
  USING (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id))
  WITH CHECK (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id));

CREATE POLICY "Delete own or managed breaks"
  ON public.work_breaks FOR DELETE TO authenticated
  USING (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id));

ALTER TABLE public.work_sessions ADD COLUMN IF NOT EXISTS break_minutes integer NOT NULL DEFAULT 0;