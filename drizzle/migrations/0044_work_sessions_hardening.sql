-- Migration 0044: F47 work sessions & breaks hardening
-- 1. Ensure check_out_at >= check_in_at
ALTER TABLE public.work_sessions
  DROP CONSTRAINT IF EXISTS work_sessions_check_out_after_check_in;

ALTER TABLE public.work_sessions
  ADD CONSTRAINT work_sessions_check_out_after_check_in
  CHECK (check_out_at IS NULL OR check_out_at >= check_in_at);

-- 2. Ensure break ended_at >= started_at
ALTER TABLE public.work_breaks
  DROP CONSTRAINT IF EXISTS work_breaks_ended_after_started;

ALTER TABLE public.work_breaks
  ADD CONSTRAINT work_breaks_ended_after_started
  CHECK (ended_at IS NULL OR ended_at >= started_at);

-- 3. Reject direct API writes by non-privileged users with forged check_in_at far from now
CREATE OR REPLACE FUNCTION public.enforce_work_session_clock()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_privileged boolean;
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

  -- Disallow forged check_in_at (> 15 minutes away from current timestamp)
  IF abs(extract(epoch from (NEW.check_in_at - now()))) > 900 THEN
    RAISE EXCEPTION 'check_in_at cannot be set to a forged timestamp far from current time.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS work_sessions_enforce_clock ON public.work_sessions;
CREATE TRIGGER work_sessions_enforce_clock
  BEFORE INSERT OR UPDATE ON public.work_sessions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_work_session_clock();
