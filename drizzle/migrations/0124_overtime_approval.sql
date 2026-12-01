-- 0124: Overtime Allowance is paid only when a manager approves it (CONTEXT.md).
--
-- overtime_requests holds one row per employee per work day that went over the daily or weekly
-- overtime threshold. The server creates and refreshes the pending rows from the work sessions
-- (sessions that were checked out automatically never count). A manager with request.approve over
-- the employee approves or rejects a row from the approvals inbox; the server checks that right,
-- takes the actor from the session and writes an audit row. Payroll pays approved hours only.
--
-- Before this migration runs, the app pays NO overtime at all (the table is missing, so there
-- are no approved hours). That is the safe side for money; overtime starts again once managers
-- approve it here.
--
-- No browser writes: every insert and update goes through the server with the service role.
-- Re-running this file is a no-op.
--
-- Rollback:
--   DROP TABLE IF EXISTS public.overtime_requests;

CREATE TABLE IF NOT EXISTS public.overtime_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees (id) ON DELETE CASCADE,
  work_date date NOT NULL,
  -- Hours over the threshold as last worked out from the sessions.
  hours numeric(6,2) NOT NULL CHECK (hours >= 0),
  worked_minutes integer NOT NULL DEFAULT 0 CHECK (worked_minutes >= 0),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  -- Hours the manager approved (the hours at the moment of approval). NULL unless approved.
  approved_hours numeric(6,2) CHECK (approved_hours IS NULL OR approved_hours >= 0),
  decided_by_user_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_comment text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT overtime_requests_employee_day UNIQUE (employee_id, work_date),
  CONSTRAINT overtime_requests_decision_complete CHECK (
    (status = 'pending' AND decided_at IS NULL AND approved_hours IS NULL)
    OR (status = 'approved' AND decided_at IS NOT NULL AND approved_hours IS NOT NULL)
    OR (status = 'rejected' AND decided_at IS NOT NULL AND approved_hours IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS overtime_requests_status_idx
  ON public.overtime_requests (status, work_date);
CREATE INDEX IF NOT EXISTS overtime_requests_employee_date_idx
  ON public.overtime_requests (employee_id, work_date);

ALTER TABLE public.overtime_requests ENABLE ROW LEVEL SECURITY;

-- Read: the employee, anyone who may approve requests for them, and payroll / HR reports.
DROP POLICY IF EXISTS "overtime readable by owner" ON public.overtime_requests;
CREATE POLICY "overtime readable by owner" ON public.overtime_requests
  FOR SELECT TO authenticated
  USING (employee_id = public.current_employee_id());

DROP POLICY IF EXISTS "overtime readable by approvers" ON public.overtime_requests;
CREATE POLICY "overtime readable by approvers" ON public.overtime_requests
  FOR SELECT TO authenticated
  USING (public.can('request.approve', employee_id));

DROP POLICY IF EXISTS "overtime readable by payroll and HR reports" ON public.overtime_requests;
CREATE POLICY "overtime readable by payroll and HR reports" ON public.overtime_requests
  FOR SELECT TO authenticated
  USING (public.has_org_permission('payroll.run') OR public.has_org_permission('reports.hr'));

-- No insert, update or delete policy: browsers cannot write. Belt and braces on the grants too.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.overtime_requests FROM anon, authenticated;
REVOKE ALL ON public.overtime_requests FROM anon;
GRANT SELECT ON public.overtime_requests TO authenticated;
GRANT ALL ON public.overtime_requests TO service_role;

-- A decided row never goes back to pending and its decision is never rewritten.
CREATE OR REPLACE FUNCTION public.guard_overtime_request()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.status <> 'pending' THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.approved_hours IS DISTINCT FROM OLD.approved_hours
       OR NEW.decided_by_user_id IS DISTINCT FROM OLD.decided_by_user_id
       OR NEW.decided_at IS DISTINCT FROM OLD.decided_at
       OR NEW.decision_comment IS DISTINCT FROM OLD.decision_comment THEN
      RAISE EXCEPTION 'This overtime has already been decided.';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_overtime_request ON public.overtime_requests;
CREATE TRIGGER guard_overtime_request
  BEFORE UPDATE ON public.overtime_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_overtime_request();
