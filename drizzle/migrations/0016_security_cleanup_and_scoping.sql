-- 0016: Security cleanup, RLS scoping, and admin protection
-- Resolves:
-- 1. Restrict attendance_codes write access strictly to hr_admin (Ticket 12)
-- 2. Restrict user_roles SELECT policy strictly to self or hr_admin (Tickets 01/02)
-- 3. Consolidate duplicate SELECT policies on company_holidays, cron_job_runs, and leave_balances
-- 4. Database-level trigger preventing deletion or demotion of the last active hr_admin

-- 1. attendance_codes: drop legacy is_admin() policy and restrict writes to hr_admin
DROP POLICY IF EXISTS "codes managed by admins" ON public.attendance_codes;
DROP POLICY IF EXISTS "codes managed by hr admin" ON public.attendance_codes;

CREATE POLICY "codes managed by hr admin"
ON public.attendance_codes
FOR ALL TO authenticated
USING (public.has_role(auth.uid(), 'hr_admin'))
WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));

-- 2. user_roles: drop is_admin() read policy and restrict to self or hr_admin
DROP POLICY IF EXISTS "roles readable by self or admin" ON public.user_roles;
DROP POLICY IF EXISTS "roles readable by self or hr_admin" ON public.user_roles;

CREATE POLICY "roles readable by self or hr_admin"
ON public.user_roles
FOR SELECT TO authenticated
USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'hr_admin'));

-- 3. Consolidate duplicate SELECT policies
-- company_holidays: keep "company holidays viewable by all authenticated", drop duplicate
DROP POLICY IF EXISTS "Holidays are readable by authenticated users" ON public.company_holidays;

-- cron_job_runs: keep "cron job runs viewable by hr only", drop duplicate
DROP POLICY IF EXISTS "Admins read cron runs" ON public.cron_job_runs;

-- leave_balances: keep "leave balances viewable by self or hr", drop duplicate
DROP POLICY IF EXISTS "Balances readable by self or hr" ON public.leave_balances;

-- 4. Database-level guardrail preventing removal or demotion of the last active hr_admin
CREATE OR REPLACE FUNCTION public.guard_last_hr_admin()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_remaining integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'hr_admin' THEN
      SELECT count(DISTINCT ur.user_id) INTO v_remaining
      FROM public.user_roles ur
      JOIN public.employees e ON e.user_id = ur.user_id
      WHERE ur.role = 'hr_admin' AND e.active = true AND ur.user_id != OLD.user_id;
      IF v_remaining < 1 THEN
        RAISE EXCEPTION 'Cannot remove the last active HR Admin account.';
      END IF;
    END IF;
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.role = 'hr_admin' AND NEW.role != 'hr_admin' THEN
      SELECT count(DISTINCT ur.user_id) INTO v_remaining
      FROM public.user_roles ur
      JOIN public.employees e ON e.user_id = ur.user_id
      WHERE ur.role = 'hr_admin' AND e.active = true AND ur.user_id != OLD.user_id;
      IF v_remaining < 1 THEN
        RAISE EXCEPTION 'Cannot demote the last active HR Admin account.';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_last_hr_admin ON public.user_roles;
CREATE TRIGGER trg_guard_last_hr_admin
  BEFORE UPDATE OR DELETE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.guard_last_hr_admin();
