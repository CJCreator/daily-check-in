-- Migration 0036 (WP3): access control and security fixes.
--
-- F58: is_admin() == hr_admin OR manager. It still guards two live policies
-- that should be HR-only: "HR admins manage shift settings" on
-- work_shift_settings, and the "teams readable in scope" policy from
-- migration 0033. (Every other historical is_admin() policy — on teams,
-- employees, approval_chains, approval_chain_stages, attendance_codes,
-- user_roles — was already replaced by migrations 0007/0016 with scoped
-- has_role()/can_manage_*() equivalents; only these two remained live.)
--
-- F11: migration 0033's "teams readable in scope" policy also has a real
-- gap independent of is_admin() — its member-visibility branch
-- (`EXISTS (SELECT 1 FROM employees e WHERE e.team_id = teams.id)`) never
-- actually checks whether the *viewer* can see that member, so any
-- signed-in employee can read the name/lead of every non-empty team, not
-- just teams that contain someone they can already view. It also hides an
-- empty team from the manager who manages it (no members ⇒ EXISTS is
-- false) unless that manager happens to be its lead_employee_id.

-- 1. work_shift_settings: HR only, not "HR or any manager".
DROP POLICY IF EXISTS "HR admins manage shift settings" ON public.work_shift_settings;
CREATE POLICY "HR admins manage shift settings"
  ON public.work_shift_settings FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'hr_admin'))
  WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));

-- 2. teams: HR-only branch (not manager-inclusive), a manager sees every
--    team they manage even if it currently has no members, and the
--    member-visibility branch is scoped to members the viewer can actually
--    see (can_view_employee is SECURITY DEFINER, so referencing it here
--    does not re-trigger employees' own RLS — no recursion).
DROP POLICY IF EXISTS "teams readable in scope" ON public.teams;
CREATE POLICY "teams readable in scope" ON public.teams
  FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr_admin')
    OR lead_employee_id = public.current_employee_id()
    OR EXISTS (
      SELECT 1 FROM public.manager_teams mt
      WHERE mt.team_id = teams.id
        AND mt.manager_employee_id = public.current_employee_id()
    )
    OR EXISTS (
      SELECT 1 FROM public.employees e
      WHERE e.team_id = teams.id AND public.can_view_employee(e.id)
    )
  );

-- F17: an employee can currently 1-tap-punch *any* attendance code as
-- approved — including codes that require approval (CL) or aren't
-- self-markable at all (WO, PH) — because punchAttendance validates `mode`
-- but never actually restricts `codeId`, and nothing at the database level
-- ties a code to who may self-mark it. Verified live: an employee's own
-- token could upsert today as CL/approved (200) and PH/approved (200).
--
-- 3a. A code must now say whether it can be self-punched (the Mark/Home
--     "I'm in the office / WFH" buttons); everything else — leave codes,
--     WO, PH, LA — must go through a request or a manager/HR action.
ALTER TABLE public.attendance_codes
  ADD COLUMN IF NOT EXISTS self_punchable BOOLEAN NOT NULL DEFAULT false;
UPDATE public.attendance_codes SET self_punchable = true
  WHERE short_code IN ('P', 'WFH', 'OD') AND requires_approval = false;

-- 3b. Defence in depth at the database level: application code
-- (punchAttendance) is the primary guard, but a direct PostgREST call with
-- the employee's own JWT must be refused too. Skip the check entirely for
-- writes made with the service-role key (auth.uid() IS NULL) — those are
-- server functions that already did their own HR/manager authorization;
-- this only constrains a non-privileged caller writing their own or
-- someone else's row directly.
CREATE OR REPLACE FUNCTION public.enforce_attendance_self_punch()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_privileged boolean;
  v_requires_approval boolean;
  v_self_punchable boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT public.has_role(auth.uid(), 'hr_admin')
      OR public.can_manage_team(e.team_id)
    INTO v_privileged
  FROM public.employees e WHERE e.id = NEW.employee_id;

  IF COALESCE(v_privileged, false) THEN
    RETURN NEW;
  END IF;

  SELECT requires_approval, self_punchable
    INTO v_requires_approval, v_self_punchable
  FROM public.attendance_codes WHERE id = NEW.code_id;

  IF v_requires_approval IS NULL THEN
    RAISE EXCEPTION 'Unknown attendance code.';
  END IF;

  IF v_requires_approval OR NOT v_self_punchable THEN
    RAISE EXCEPTION 'This attendance code cannot be self-marked.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_attendance_self_punch ON public.attendance_entries;
CREATE TRIGGER trg_enforce_attendance_self_punch
  BEFORE INSERT OR UPDATE ON public.attendance_entries
  FOR EACH ROW EXECUTE FUNCTION public.enforce_attendance_self_punch();
