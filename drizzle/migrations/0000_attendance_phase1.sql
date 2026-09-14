-- Roles
CREATE TYPE public.app_role AS ENUM ('employee', 'team_lead', 'manager', 'hr_admin');

-- Teams
CREATE TABLE public.teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  lead_employee_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.teams TO authenticated;
GRANT ALL ON public.teams TO service_role;
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;

-- Employees
CREATE TABLE public.employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid UNIQUE,
  name text NOT NULL,
  email text NOT NULL,
  team_id uuid REFERENCES public.teams(id) ON DELETE SET NULL,
  join_date date NOT NULL DEFAULT current_date,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.employees TO authenticated;
GRANT ALL ON public.employees TO service_role;
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.teams
  ADD CONSTRAINT teams_lead_employee_fk
  FOREIGN KEY (lead_employee_id) REFERENCES public.employees(id) ON DELETE SET NULL;

-- Roles table
CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  role public.app_role NOT NULL,
  UNIQUE (user_id, role)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

-- Managers to teams
CREATE TABLE public.manager_teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  manager_employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  UNIQUE (manager_employee_id, team_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.manager_teams TO authenticated;
GRANT ALL ON public.manager_teams TO service_role;
ALTER TABLE public.manager_teams ENABLE ROW LEVEL SECURITY;

-- Attendance codes
CREATE TABLE public.attendance_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  short_code text NOT NULL UNIQUE,
  label text NOT NULL,
  color text NOT NULL DEFAULT '#64748b',
  requires_approval boolean NOT NULL DEFAULT false,
  archived boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.attendance_codes TO authenticated;
GRANT ALL ON public.attendance_codes TO service_role;
ALTER TABLE public.attendance_codes ENABLE ROW LEVEL SECURITY;

-- Attendance entries
CREATE TABLE public.attendance_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  date date NOT NULL,
  code_id uuid NOT NULL REFERENCES public.attendance_codes(id) ON DELETE RESTRICT,
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, date)
);
CREATE INDEX attendance_entries_date_idx ON public.attendance_entries (date);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.attendance_entries TO authenticated;
GRANT ALL ON public.attendance_entries TO service_role;
ALTER TABLE public.attendance_entries ENABLE ROW LEVEL SECURITY;

-- Helper functions
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role);
$$;

CREATE OR REPLACE FUNCTION public.current_employee_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM public.employees WHERE user_id = auth.uid() LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_role(auth.uid(), 'hr_admin') OR public.has_role(auth.uid(), 'manager');
$$;

CREATE OR REPLACE FUNCTION public.can_view_employee(_target_employee_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    public.has_role(auth.uid(), 'hr_admin')
    OR EXISTS (SELECT 1 FROM public.employees e WHERE e.id = _target_employee_id AND e.user_id = auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.employees e
      JOIN public.teams t ON t.id = e.team_id
      WHERE e.id = _target_employee_id
        AND t.lead_employee_id = public.current_employee_id()
    )
    OR EXISTS (
      SELECT 1 FROM public.employees e
      JOIN public.manager_teams mt ON mt.team_id = e.team_id
      WHERE e.id = _target_employee_id
        AND mt.manager_employee_id = public.current_employee_id()
    );
$$;

-- Policies: teams
CREATE POLICY "teams readable by authenticated" ON public.teams
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "teams managed by admins" ON public.teams
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Policies: employees
CREATE POLICY "employees viewable in scope" ON public.employees
  FOR SELECT TO authenticated USING (public.can_view_employee(id));
CREATE POLICY "employees managed by admins" ON public.employees
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Policies: user_roles
CREATE POLICY "own roles readable" ON public.user_roles
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY "roles managed by hr admin" ON public.user_roles
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'hr_admin'))
  WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));

-- Policies: manager_teams
CREATE POLICY "manager teams readable" ON public.manager_teams
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "manager teams managed by hr admin" ON public.manager_teams
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'hr_admin'))
  WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));

-- Policies: attendance_codes
CREATE POLICY "codes readable by authenticated" ON public.attendance_codes
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "codes managed by admins" ON public.attendance_codes
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Policies: attendance_entries
CREATE POLICY "entries readable in scope" ON public.attendance_entries
  FOR SELECT TO authenticated USING (public.can_view_employee(employee_id));
CREATE POLICY "entries insertable in scope" ON public.attendance_entries
  FOR INSERT TO authenticated WITH CHECK (public.can_view_employee(employee_id));
CREATE POLICY "entries updatable in scope" ON public.attendance_entries
  FOR UPDATE TO authenticated
  USING (public.can_view_employee(employee_id))
  WITH CHECK (public.can_view_employee(employee_id));
CREATE POLICY "entries deletable in scope" ON public.attendance_entries
  FOR DELETE TO authenticated USING (public.can_view_employee(employee_id));

-- updated_at trigger
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER attendance_entries_touch
  BEFORE UPDATE ON public.attendance_entries
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Auto-create employee + role on signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_has_admin boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE role = 'hr_admin') INTO v_has_admin;

  INSERT INTO public.employees (user_id, name, email)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data ->> 'name', split_part(NEW.email, '@', 1)),
    NEW.email
  )
  ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, CASE WHEN v_has_admin THEN 'employee'::public.app_role ELSE 'hr_admin'::public.app_role END)
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Seed codes
INSERT INTO public.attendance_codes (short_code, label, color, requires_approval, sort_order) VALUES
  ('P',   'Present',            '#16a34a', false, 1),
  ('WO',  'Week Off',           '#94a3b8', false, 2),
  ('PH',  'Paid Holiday',       '#0ea5e9', false, 3),
  ('CL',  'Casual Leave',       '#f59e0b', true,  4),
  ('WFH', 'Work From Home',     '#6366f1', false, 5),
  ('LA',  'Late Arrival',       '#ef4444', false, 6),
  ('HCL', 'Half-day Comp Leave','#d946ef', true,  7),
  ('CCL', 'Casual Comp Leave',  '#a855f7', true,  8),
  ('OD',  'On Duty',            '#0d9488', false, 9);

-- Seed a default team
INSERT INTO public.teams (name) VALUES ('General');
