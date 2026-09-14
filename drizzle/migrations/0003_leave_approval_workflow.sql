-- Approval chains, one per attendance code
CREATE TABLE public.approval_chains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code_id uuid NOT NULL UNIQUE REFERENCES public.attendance_codes(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.approval_chain_stages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chain_id uuid NOT NULL REFERENCES public.approval_chains(id) ON DELETE CASCADE,
  stage_order integer NOT NULL,
  approver_role public.app_role NOT NULL,
  timeout_days integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chain_id, stage_order)
);

-- Leave requests
CREATE TABLE public.leave_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  code_id uuid NOT NULL REFERENCES public.attendance_codes(id) ON DELETE RESTRICT,
  date date NOT NULL,
  note text,
  chain_id uuid REFERENCES public.approval_chains(id) ON DELETE SET NULL,
  current_stage integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'pending',
  visible_status text NOT NULL DEFAULT 'applied',
  stage_entered_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX leave_requests_active_day
  ON public.leave_requests (employee_id, date)
  WHERE status IN ('pending', 'approved');

CREATE TABLE public.leave_request_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.leave_requests(id) ON DELETE CASCADE,
  stage_order integer,
  action text NOT NULL,
  actor_employee_id uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  actor_role public.app_role,
  comment text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX leave_request_events_request_idx ON public.leave_request_events (request_id, created_at);

-- Attendance entries gain an approval state + link to the request
ALTER TABLE public.attendance_entries
  ADD COLUMN approval_state text NOT NULL DEFAULT 'approved',
  ADD COLUMN leave_request_id uuid REFERENCES public.leave_requests(id) ON DELETE SET NULL;

-- Grants
GRANT SELECT, INSERT, UPDATE, DELETE ON public.approval_chains TO authenticated;
GRANT ALL ON public.approval_chains TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.approval_chain_stages TO authenticated;
GRANT ALL ON public.approval_chain_stages TO service_role;
GRANT SELECT, INSERT ON public.leave_requests TO authenticated;
GRANT ALL ON public.leave_requests TO service_role;
GRANT SELECT ON public.leave_request_events TO authenticated;
GRANT ALL ON public.leave_request_events TO service_role;

ALTER TABLE public.approval_chains ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approval_chain_stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_request_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "chains readable by authenticated" ON public.approval_chains
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "chains managed by admins" ON public.approval_chains
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "chain stages readable by authenticated" ON public.approval_chain_stages
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "chain stages managed by admins" ON public.approval_chain_stages
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "requests readable in scope" ON public.leave_requests
  FOR SELECT TO authenticated USING (public.can_view_employee(employee_id));
CREATE POLICY "requests insertable by owner" ON public.leave_requests
  FOR INSERT TO authenticated WITH CHECK (employee_id = public.current_employee_id());

CREATE OR REPLACE FUNCTION public.can_view_request(_request_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.leave_requests r
    WHERE r.id = _request_id AND public.can_view_employee(r.employee_id)
  );
$$;

CREATE POLICY "request events readable in scope" ON public.leave_request_events
  FOR SELECT TO authenticated USING (public.can_view_request(request_id));

CREATE TRIGGER leave_requests_touch
  BEFORE UPDATE ON public.leave_requests
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER approval_chains_touch
  BEFORE UPDATE ON public.approval_chains
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
