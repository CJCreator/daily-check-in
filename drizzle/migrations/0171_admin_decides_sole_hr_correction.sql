-- 0171: an Admin can also decide the only HR person's own attendance corrections.
--
-- What: admin_stands_in_for_sole_hr() now holds the one test of "this Admin may stand in for this
-- person": the actor is an Admin and not that person, the person is HR, and no other active HR
-- person exists. admin_may_decide_request() (0167) uses it, no longer limits itself to leave, and
-- also covers a step that nobody can act on. transition_request is unchanged: it already asks
-- admin_may_decide_request() and writes the audit entry. The app asks the new function for an
-- unconfirmed day (a missed check-out), which is not a request.
-- Why: owner decision, 30 December 2026.
-- Needs: 0167.
-- Undo: re-run admin_may_decide_request from 0167, then
--   DROP FUNCTION IF EXISTS public.admin_stands_in_for_sole_hr(uuid, uuid);

CREATE OR REPLACE FUNCTION public.admin_stands_in_for_sole_hr(_employee_id uuid, _actor_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.employees o
    WHERE o.id = _employee_id
      AND o.user_id IS DISTINCT FROM _actor_user_id
      AND public.has_role(_actor_user_id, 'admin')
      AND public.has_role(o.user_id, 'hr_admin')
      AND NOT EXISTS (
        SELECT 1
        FROM public.user_roles ur
        JOIN public.employees e ON e.user_id = ur.user_id
        WHERE ur.role = 'hr_admin'
          AND ur.user_id <> o.user_id
          AND e.active
          AND e.status = 'active'
          -- Someone past their last working day has left, even while the settlement is open.
          AND COALESCE(e.last_working_day, e.exit_date, 'infinity'::date)
              >= (now() AT TIME ZONE 'Asia/Kolkata')::date
          AND public.has_role(ur.user_id, 'hr_admin')
      )
  );
$$;
REVOKE ALL ON FUNCTION public.admin_stands_in_for_sole_hr(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_stands_in_for_sole_hr(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_may_decide_request(_request_id uuid, _actor_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.leave_requests q
    WHERE q.id = _request_id
      AND public.admin_stands_in_for_sole_hr(q.employee_id, _actor_user_id)
      AND (
        q.status <> 'pending'
        OR NOT EXISTS (
          SELECT 1 FROM public.approval_chain_stages s
          WHERE s.chain_id = q.chain_id AND s.stage_order = q.current_stage
            AND s.approver_role <> 'hr_admin'
            AND public.stage_has_approver(s.approver_role, q.employee_id)
        )
      )
  );
$$;
REVOKE ALL ON FUNCTION public.admin_may_decide_request(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_may_decide_request(uuid, uuid) TO service_role;
