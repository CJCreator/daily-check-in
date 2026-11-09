-- -----------------------------------------------------------------------------
-- 0101. One last-admin guard for admin and hr_admin on every write path (DB-14, REM-016).
--
-- Before this migration the guard was split three ways:
--   * guard_last_hr_admin (0020) covered hr_admin on user_roles only, and counted e.active alone;
--   * revoke_role_guarded (0098) covered admin only, and only through the RPC;
--   * a direct DELETE of an admin row, or a deactivation, archive or hard delete of the holder on
--     employees, was not guarded for either role.
--
-- After this migration one definition and one lock cover every path:
--   * "active holder" is public.is_active_employee_standing: the 0098 definition (active, not
--     archived, not deleted, not settled_and_archived) plus alumni (D8, provisional). has_role()
--     excludes the same people, so the guard counts exactly the people who can act in the role.
--   * Statement-level AFTER triggers on user_roles and employees refuse any statement that leaves
--     admin or hr_admin without an active holder when the statement touched an active holder. They
--     run for every caller (owner, service_role, authenticated). They check the statement's final
--     state, so a bulk DELETE of every holder is refused as one unit.
--   * revoke_role_guarded keeps its signature, grants and 'last_active_admin' message, and takes the
--     same lock and definition.
--
-- Nothing is dropped except the superseded trigger and function. No data is changed.
-- -----------------------------------------------------------------------------

-- 1. One definition of an active employee, shared by the guard, the RPC and the helpers.
CREATE OR REPLACE FUNCTION public.is_active_employee_standing(
  _active boolean,
  _is_archived boolean,
  _deleted_at timestamptz,
  _offboarding_status text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT COALESCE(_active, false)
    AND NOT COALESCE(_is_archived, false)
    AND _deleted_at IS NULL
    AND _offboarding_status IS DISTINCT FROM 'settled_and_archived'
    AND _offboarding_status IS DISTINCT FROM 'alumni';
$$;

-- Only the guard triggers and the RPC use it, and they run as the owner, so browser roles do not need it.
REVOKE EXECUTE ON FUNCTION public.is_active_employee_standing(boolean, boolean, timestamptz, text)
  FROM PUBLIC, anon, authenticated;

-- 2. Active holders of a role, leaving out one user (NULL leaves nobody out).
CREATE OR REPLACE FUNCTION public.active_role_holder_count(_role public.app_role, _except_user uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT count(DISTINCT ur.user_id)::integer
  FROM public.user_roles ur
  JOIN public.employees e ON e.user_id = ur.user_id
  WHERE ur.role = _role
    AND ur.user_id IS DISTINCT FROM _except_user
    AND public.is_active_employee_standing(e.active, e.is_archived, e.deleted_at, e.offboarding_status);
$$;

-- The count reads every user's roles, so browser roles do not get it directly. The triggers and the
-- RPC are SECURITY DEFINER and reach it as the owner.
REVOKE EXECUTE ON FUNCTION public.active_role_holder_count(public.app_role, uuid)
  FROM PUBLIC, anon, authenticated;

-- 3. has_role() excludes alumni (D8). Same signature, so existing grants and policies are kept.
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.employees e
    WHERE e.user_id = _user_id
      AND (e.active = false OR e.offboarding_status IN ('alumni', 'settled_and_archived'))
  );
$$;

-- 4. Statement-level guards. A row-level check would see the statement's starting snapshot and let
--    every row through, because each row still sees the others. The AFTER statement check sees the
--    final state, so bulk writes are judged as a whole. The advisory lock serialises the check with
--    revoke_role_guarded and with concurrent writers, and the count runs after the lock is taken.
--    The lock is taken only when the statement touched an active holder, so unrelated employee
--    updates do not queue behind it.
CREATE OR REPLACE FUNCTION public.guard_last_admin_on_user_roles()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _role public.app_role;
  _removed_holder boolean;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM old_rows o
    JOIN public.employees e ON e.user_id = o.user_id
    WHERE o.role IN ('admin', 'hr_admin')
      AND public.is_active_employee_standing(e.active, e.is_archived, e.deleted_at, e.offboarding_status)
  ) THEN
    RETURN NULL;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('last_admin_guard', 0));
  FOREACH _role IN ARRAY ARRAY['admin'::public.app_role, 'hr_admin'::public.app_role] LOOP
    SELECT EXISTS (
      SELECT 1
      FROM old_rows o
      JOIN public.employees e ON e.user_id = o.user_id
      WHERE o.role = _role
        AND public.is_active_employee_standing(e.active, e.is_archived, e.deleted_at, e.offboarding_status)
    ) INTO _removed_holder;
    IF _removed_holder AND public.active_role_holder_count(_role, NULL) = 0 THEN
      IF _role = 'admin' THEN
        RAISE EXCEPTION 'Cannot remove the last active Admin account.'
          USING ERRCODE = 'check_violation', HINT = 'Grant Admin to someone else first.';
      END IF;
      RAISE EXCEPTION 'Cannot remove the last active HR Admin account.'
        USING ERRCODE = 'check_violation', HINT = 'Grant HR Admin to someone else first.';
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_last_admin_on_employees()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _role public.app_role;
  _removed_holder boolean;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM old_rows o
    WHERE public.is_active_employee_standing(o.active, o.is_archived, o.deleted_at, o.offboarding_status)
      AND EXISTS (
        SELECT 1 FROM public.user_roles ur
        WHERE ur.user_id = o.user_id AND ur.role IN ('admin', 'hr_admin')
      )
  ) THEN
    RETURN NULL;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('last_admin_guard', 0));
  FOREACH _role IN ARRAY ARRAY['admin'::public.app_role, 'hr_admin'::public.app_role] LOOP
    SELECT EXISTS (
      SELECT 1
      FROM old_rows o
      WHERE public.is_active_employee_standing(o.active, o.is_archived, o.deleted_at, o.offboarding_status)
        AND EXISTS (
          SELECT 1 FROM public.user_roles ur WHERE ur.user_id = o.user_id AND ur.role = _role
        )
    ) INTO _removed_holder;
    IF _removed_holder AND public.active_role_holder_count(_role, NULL) = 0 THEN
      IF _role = 'admin' THEN
        RAISE EXCEPTION 'Cannot deactivate or remove the last active Admin account.'
          USING ERRCODE = 'check_violation', HINT = 'Grant Admin to someone else first.';
      END IF;
      RAISE EXCEPTION 'Cannot deactivate or remove the last active HR Admin account.'
        USING ERRCODE = 'check_violation', HINT = 'Grant HR Admin to someone else first.';
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

-- Trigger functions run when their table changes, not when called, so browser roles do not need EXECUTE.
REVOKE EXECUTE ON FUNCTION public.guard_last_admin_on_user_roles(), public.guard_last_admin_on_employees()
  FROM PUBLIC, anon, authenticated;

-- 5. Replace the superseded row-level trigger and its function. A transition table allows one event
--    per trigger and no column list, so each statement type gets its own trigger.
DROP TRIGGER IF EXISTS trg_guard_last_hr_admin ON public.user_roles;
DROP FUNCTION IF EXISTS public.guard_last_hr_admin();

DROP TRIGGER IF EXISTS trg_guard_last_admin_user_roles_upd ON public.user_roles;
CREATE TRIGGER trg_guard_last_admin_user_roles_upd
  AFTER UPDATE ON public.user_roles
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_last_admin_on_user_roles();

DROP TRIGGER IF EXISTS trg_guard_last_admin_user_roles_del ON public.user_roles;
CREATE TRIGGER trg_guard_last_admin_user_roles_del
  AFTER DELETE ON public.user_roles
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_last_admin_on_user_roles();

DROP TRIGGER IF EXISTS trg_guard_last_admin_employees_upd ON public.employees;
CREATE TRIGGER trg_guard_last_admin_employees_upd
  AFTER UPDATE ON public.employees
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_last_admin_on_employees();

DROP TRIGGER IF EXISTS trg_guard_last_admin_employees_del ON public.employees;
CREATE TRIGGER trg_guard_last_admin_employees_del
  AFTER DELETE ON public.employees
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_last_admin_on_employees();

-- 6. revoke_role_guarded: same signature, grants and error code. The pre-check gives the RPC caller a
--    clear error before the delete. The triggers stay the backstop for every other path. The check
--    now covers hr_admin as well as admin, and it applies only to the two guarded roles.
CREATE OR REPLACE FUNCTION public.revoke_role_guarded(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _held boolean;
  _target_active boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('last_admin_guard', 0));

  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role
  ) INTO _held;
  IF NOT _held THEN
    RETURN false;
  END IF;

  IF _role IN ('admin', 'hr_admin') THEN
    SELECT EXISTS (
      SELECT 1 FROM public.employees e
      WHERE e.user_id = _user_id
        AND public.is_active_employee_standing(e.active, e.is_archived, e.deleted_at, e.offboarding_status)
    ) INTO _target_active;

    IF _target_active AND public.active_role_holder_count(_role, _user_id) = 0 THEN
      IF _role = 'admin' THEN
        RAISE EXCEPTION 'last_active_admin'
          USING ERRCODE = 'check_violation', HINT = 'Grant Admin to someone else first.';
      END IF;
      RAISE EXCEPTION 'last_active_hr_admin'
        USING ERRCODE = 'check_violation', HINT = 'Grant HR Admin to someone else first.';
    END IF;
  END IF;

  DELETE FROM public.user_roles WHERE user_id = _user_id AND role = _role;
  RETURN true;
END;
$$;
