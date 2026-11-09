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
--   * "active holder" is public.is_active_employee_standing: active, not archived, not deleted, not
--     settled_and_archived, and not alumni (D8, provisional). The guard and the TypeScript rules in
--     src/lib/role-grants.ts (isEmployeeActive) use this same definition.
--   * has_role() does NOT use the same definition. It excludes active = false and the offboarding
--     statuses alumni and settled_and_archived. It does not look at is_archived or deleted_at, so it
--     can still return true for an archived or soft-deleted employee whose active flag is true. The
--     guard does not count such a person as a holder. Recorded as NEW-REM-016F-1; not changed here.
--   * Statement-level AFTER triggers on user_roles and employees refuse any statement that leaves
--     admin or hr_admin without an active holder when the statement touched an active holder. They
--     run for every caller (owner, service_role, authenticated). They check the statement's final
--     state, so a bulk DELETE of every holder is refused as one unit.
--   * revoke_role_guarded keeps its signature, grants and 'last_active_admin' message, adds the
--     'last_active_hr_admin' refusal for HR Admin, and takes the same lock and definition.
--
-- Lock order (REM-016 fix). Every path takes the advisory lock 'last_admin_guard' before it takes any
-- row lock on user_roles or employees:
--   1. revoke_role_guarded takes the lock first, then reads and deletes.
--   2. A BEFORE STATEMENT trigger (take_last_admin_guard_lock) takes the same lock before any UPDATE or
--      DELETE statement on user_roles or employees touches a row. A BEFORE statement trigger cannot read
--      the old rows, so it takes the lock for every such statement, not only those that touch a holder.
--      The cost: UPDATE and DELETE statements on those two tables queue behind each other for the length
--      of their transaction. Inserts are not locked.
--   3. The AFTER statement checks only read, under the lock held since step 1 or 2. They do not take it.
-- A direct DELETE that held a row lock while it waited for the lock could deadlock with the RPC, which
-- held the lock while it waited for the row. Taking the lock first on both paths removes that cycle.
--
-- Migration 0101 is unreleased. This revision replaces its earlier body in place, so no new migration
-- number was added and drizzle/migrations/meta/_journal.json is unchanged.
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

-- 3. has_role() excludes alumni (D8). Same signature, so existing grants and policies are kept. It does
--    not exclude is_archived or deleted_at; see the header and NEW-REM-016F-1.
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
--    final state, so bulk writes are judged as a whole.
--
--    The lock comes first. take_last_admin_guard_lock is a BEFORE STATEMENT trigger on UPDATE and DELETE
--    of user_roles and employees, so it runs before any row of the statement is locked. The AFTER checks
--    below count under that lock and do not take it again. Lock order is in the header.
CREATE OR REPLACE FUNCTION public.take_last_admin_guard_lock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('last_admin_guard', 0));
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.take_last_admin_guard_lock()
  FROM PUBLIC, anon, authenticated;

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

  -- The lock is already held: take_last_admin_guard_lock ran BEFORE this statement.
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

  -- The lock is already held: take_last_admin_guard_lock ran BEFORE this statement.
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

-- Lock first (see the header). BEFORE STATEMENT runs before any row of the statement is locked.
DROP TRIGGER IF EXISTS trg_last_admin_lock_user_roles ON public.user_roles;
CREATE TRIGGER trg_last_admin_lock_user_roles
  BEFORE UPDATE OR DELETE ON public.user_roles
  FOR EACH STATEMENT EXECUTE FUNCTION public.take_last_admin_guard_lock();

DROP TRIGGER IF EXISTS trg_last_admin_lock_employees ON public.employees;
CREATE TRIGGER trg_last_admin_lock_employees
  BEFORE UPDATE OR DELETE ON public.employees
  FOR EACH STATEMENT EXECUTE FUNCTION public.take_last_admin_guard_lock();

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
