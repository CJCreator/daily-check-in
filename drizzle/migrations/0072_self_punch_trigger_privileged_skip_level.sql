-- 0072: Skip-level managers may enter any attendance code for their report.
--
-- Decision (owner, 2026-10-29): team leads stay limited to self-markable codes (P, WFH, OD) for
-- their team; HR and the skip-level manager can enter any code.
--
-- enforce_attendance_self_punch (0036) treats a writer as privileged when they are HR or manage the
-- employee's team. A skip-level manager is neither, so they were held to self-markable codes. The
-- function body below is the 0036 body with one addition: can_override(employee) (the caller is
-- the employee's skip-level manager) is privileged. Team leads are not added, so their limit stays.
--
-- Everything else in the trigger is unchanged: the self-markable check for non-privileged writers,
-- and the "Unknown attendance code" check.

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

  -- Privileged writers may enter any code: HR, the team's manager, or the employee's skip-level manager.
  SELECT public.has_role(auth.uid(), 'hr_admin')
      OR public.can_manage_team(e.team_id)
      OR public.can_override(NEW.employee_id)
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
