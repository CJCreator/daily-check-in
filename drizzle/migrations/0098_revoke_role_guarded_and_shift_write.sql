-- -----------------------------------------------------------------------------
-- 0098. Two hardening changes from WP 3.3 / 3.5 / 3.6.
--
-- 1. public.revoke_role_guarded(): the last-Admin guard as one atomic step.
--    The earlier guard (src/lib/role-grants.server.ts) deleted the row, counted the active
--    holders that remained and put the row back when none did. That left a brief window with no
--    Admin and could not be made atomic through PostgREST. This function takes an advisory lock
--    for the role, refuses to remove the last active holder of `admin`, and only then deletes.
--    "Active holder" is the definition the TypeScript rules use (isEmployeeActive in
--    src/lib/role-grants.ts): the employee is active, not archived, not deleted and not
--    settled_and_archived. Revoking a role from someone who is not an active holder is never
--    refused, because it cannot reduce the number of active Admins.
--    Returns true when a row was removed, false when the person did not hold the role.
--    Only the service role may call it (same invariants as 0085).
--
-- 2. Shift times are no longer written from the browser. The work-hours dashboard now calls the
--    server function setEmployeeShift (checks people.edit, policies.manage or manager scope, and
--    writes an audit row). The column grant from 0055 is removed, so `authenticated` holds no
--    write privilege on public.employees at all.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.revoke_role_guarded(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _held boolean;
  _target_active boolean;
  _others integer;
BEGIN
  -- One revoke per role at a time, held until this transaction ends.
  PERFORM pg_advisory_xact_lock(hashtextextended('revoke_role_guarded:' || _role::text, 0));

  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role
  ) INTO _held;
  IF NOT _held THEN
    RETURN false;
  END IF;

  IF _role = 'admin' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.employees e
      WHERE e.user_id = _user_id
        AND e.active = true
        AND NOT COALESCE(e.is_archived, false)
        AND e.deleted_at IS NULL
        AND e.offboarding_status IS DISTINCT FROM 'settled_and_archived'
    ) INTO _target_active;

    IF _target_active THEN
      SELECT count(*) INTO _others
      FROM public.user_roles ur
      JOIN public.employees e ON e.user_id = ur.user_id
      WHERE ur.role = 'admin'
        AND ur.user_id <> _user_id
        AND e.active = true
        AND NOT COALESCE(e.is_archived, false)
        AND e.deleted_at IS NULL
        AND e.offboarding_status IS DISTINCT FROM 'settled_and_archived';
      IF _others = 0 THEN
        RAISE EXCEPTION 'last_active_admin'
          USING ERRCODE = 'check_violation',
                HINT = 'Grant Admin to someone else first.';
      END IF;
    END IF;
  END IF;

  DELETE FROM public.user_roles WHERE user_id = _user_id AND role = _role;
  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.revoke_role_guarded(uuid, public.app_role) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_role_guarded(uuid, public.app_role) TO service_role;

REVOKE UPDATE (shift_start_time, shift_end_time) ON public.employees FROM authenticated;
