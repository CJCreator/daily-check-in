-- 0103: the browser grant matrix, as code (REM-041).
--
-- Findings:
--   DB-08  authenticated (and anon) held INSERT/UPDATE/DELETE on ~35 public tables. The app writes
--          those through server functions (service_role). The only direct browser write left is
--          notifications.read_at (src/lib/notifications.ts). Revoke everything else.
--   DB-22  write policies left behind by earlier revokes: a future GRANT would silently reopen them.
--          Drop them. FOR ALL policies also grant reads, so each is replaced by an equivalent
--          FOR SELECT policy with the same predicate; reads do not change.
--   DB-21  EXECUTE on trigger functions stayed with authenticated (0056 granted it, 0085 revoked only
--          four). Triggers fire without EXECUTE, so revoke it from every trigger function. Invoker
--          functions without a fixed search_path get one.
--   DB-23  role_permissions was readable by every signed-in user. Scope it to roles.assign holders
--          and to the caller's own roles. permissions (the key catalogue) stays readable.
--   DB-20  can_access_payslip_file(uuid, text) let any signed-in user ask about any user id. The
--          body now uses auth.uid(). The signature stays, so the storage policy is unchanged.
--   DB-18  employees: DELETE was already revoked from authenticated and its policy was dead. A
--          BEFORE DELETE guard refuses to delete an employee who is still referenced through a
--          CASCADE, RESTRICT or NO ACTION foreign key, so no history is removed silently. SET NULL
--          references are not guarded (see the REM-041 report).
--
-- Rules: no DROP TABLE/COLUMN, no data deletion. Every privilege revoked here can be restored with
-- GRANT. Written to replay on a fresh 0000..0102 database.

-- ---------------------------------------------------------------------------
-- 1. Table-level writes: anon and authenticated lose INSERT/UPDATE/DELETE everywhere.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  LOOP
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON TABLE public.%I FROM anon, authenticated', t.relname);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Column-level writes left over from earlier column grants. Table-level REVOKE does not remove
--    them, so each one is revoked explicitly.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  a record;
BEGIN
  FOR a IN
    SELECT DISTINCT c.relname, att.attname, acl.privilege_type, r.rolname
    FROM pg_attribute att
    JOIN pg_class c ON c.oid = att.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL aclexplode(att.attacl) acl
    JOIN pg_roles r ON r.oid = acl.grantee
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND r.rolname IN ('anon', 'authenticated')
      AND acl.privilege_type IN ('INSERT', 'UPDATE')
  LOOP
    EXECUTE format('REVOKE %s (%I) ON TABLE public.%I FROM %I',
                   a.privilege_type, a.attname, a.relname, a.rolname);
  END LOOP;
END $$;

-- The one direct browser write: a signed-in user marks their own notifications read.
GRANT UPDATE (read_at) ON public.notifications TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Dead write policies (their grants are gone). Dropped, not converted.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "entries deletable by authorized role" ON public.attendance_entries;
DROP POLICY IF EXISTS "entries insertable by authorized role" ON public.attendance_entries;
DROP POLICY IF EXISTS "entries updatable by authorized role" ON public.attendance_entries;
DROP POLICY IF EXISTS "employees deletable in managed scope" ON public.employees;
DROP POLICY IF EXISTS "employees insertable in managed scope" ON public.employees;
DROP POLICY IF EXISTS "employees updatable in managed scope" ON public.employees;
DROP POLICY IF EXISTS "requests insertable by owner" ON public.leave_requests;
DROP POLICY IF EXISTS "teams updatable by their manager" ON public.teams;
DROP POLICY IF EXISTS "Delete own or managed breaks" ON public.work_breaks;
DROP POLICY IF EXISTS "Log breaks for self or managed employee" ON public.work_breaks;
DROP POLICY IF EXISTS "Update own or managed breaks" ON public.work_breaks;
DROP POLICY IF EXISTS "Check in for self or managed employee" ON public.work_sessions;
DROP POLICY IF EXISTS "Update own or managed work session" ON public.work_sessions;

-- ---------------------------------------------------------------------------
-- 4. FOR ALL policies: replace each with a FOR SELECT policy using the same predicate, so reads
--    are unchanged and the write half disappears.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "chain stages managed by hr admin" ON public.approval_chain_stages;
CREATE POLICY "chain stages managed by hr admin (read)" ON public.approval_chain_stages
  FOR SELECT TO authenticated USING (public.has_org_permission('policies.manage'));

DROP POLICY IF EXISTS "chains managed by hr admin" ON public.approval_chains;
CREATE POLICY "chains managed by hr admin (read)" ON public.approval_chains
  FOR SELECT TO authenticated USING (public.has_org_permission('policies.manage'));

DROP POLICY IF EXISTS "codes managed by hr admin" ON public.attendance_codes;
CREATE POLICY "codes managed by hr admin (read)" ON public.attendance_codes
  FOR SELECT TO authenticated USING (public.has_org_permission('policies.manage'));

DROP POLICY IF EXISTS "checkpoints_catalog_hr_manage" ON public.clearance_checkpoints_catalog;
CREATE POLICY "checkpoints_catalog_hr_manage (read)" ON public.clearance_checkpoints_catalog
  FOR SELECT TO authenticated USING (public.has_org_permission('people.offboard'));

DROP POLICY IF EXISTS "company holidays writable by hr only" ON public.company_holidays;
CREATE POLICY "company holidays writable by hr only (read)" ON public.company_holidays
  FOR SELECT TO authenticated USING (public.has_org_permission('policies.manage'));

DROP POLICY IF EXISTS "company profile writable by hr only" ON public.company_profile;
CREATE POLICY "company profile writable by hr only (read)" ON public.company_profile
  FOR SELECT TO authenticated USING (public.has_org_permission('settings.manage'));

DROP POLICY IF EXISTS "salary history hr admin only" ON public.employee_salary_history;
CREATE POLICY "salary history hr admin only (read)" ON public.employee_salary_history
  FOR SELECT TO authenticated USING (public.has_org_permission('salary.edit'));

DROP POLICY IF EXISTS "fnf_clearances_hr_manage" ON public.fnf_clearances;
CREATE POLICY "fnf_clearances_hr_manage (read)" ON public.fnf_clearances
  FOR SELECT TO authenticated USING (public.has_org_permission('fnf.settle'));

DROP POLICY IF EXISTS "fnf_settings_hr_manage" ON public.fnf_settings;
CREATE POLICY "fnf_settings_hr_manage (read)" ON public.fnf_settings
  FOR SELECT TO authenticated USING (public.has_org_permission('fnf.settle'));

DROP POLICY IF EXISTS "fnf_settlements_hr_manage" ON public.fnf_settlements;
CREATE POLICY "fnf_settlements_hr_manage (read)" ON public.fnf_settlements
  FOR SELECT TO authenticated USING (public.has_org_permission('fnf.settle'));

DROP POLICY IF EXISTS "leave balances writable by hr only" ON public.leave_balances;
CREATE POLICY "leave balances writable by hr only (read)" ON public.leave_balances
  FOR SELECT TO authenticated USING (public.has_org_permission('leave.balance.adjust'));

DROP POLICY IF EXISTS "leave rules writable by hr only" ON public.leave_rules;
CREATE POLICY "leave rules writable by hr only (read)" ON public.leave_rules
  FOR SELECT TO authenticated USING (public.has_org_permission('policies.manage'));

DROP POLICY IF EXISTS "manager teams managed by hr admin" ON public.manager_teams;
CREATE POLICY "manager teams managed by hr admin (read)" ON public.manager_teams
  FOR SELECT TO authenticated USING (public.has_org_permission('teams.manage'));

DROP POLICY IF EXISTS "notification templates writable by hr only" ON public.notification_templates;
CREATE POLICY "notification templates writable by hr only (read)" ON public.notification_templates
  FOR SELECT TO authenticated USING (public.has_org_permission('settings.manage'));

DROP POLICY IF EXISTS "payroll overrides hr only" ON public.payroll_run_overrides;
CREATE POLICY "payroll overrides hr only (read)" ON public.payroll_run_overrides
  FOR SELECT TO authenticated USING (public.has_org_permission('payroll.run'));

DROP POLICY IF EXISTS "payroll runs hr only" ON public.payroll_runs;
CREATE POLICY "payroll runs hr only (read)" ON public.payroll_runs
  FOR SELECT TO authenticated USING (public.has_org_permission('payroll.run'));

DROP POLICY IF EXISTS "payslips writable by hr" ON public.payslips;
CREATE POLICY "payslips writable by hr (read)" ON public.payslips
  FOR SELECT TO authenticated USING (public.has_org_permission('payroll.run'));

DROP POLICY IF EXISTS "salary rules hr only" ON public.salary_rules;
CREATE POLICY "salary rules hr only (read)" ON public.salary_rules
  FOR SELECT TO authenticated USING (public.has_org_permission('payroll.run'));

DROP POLICY IF EXISTS "teams managed by hr admin" ON public.teams;
CREATE POLICY "teams managed by hr admin (read)" ON public.teams
  FOR SELECT TO authenticated USING (public.has_org_permission('teams.manage'));

DROP POLICY IF EXISTS "roles managed by hr admin" ON public.user_roles;
CREATE POLICY "roles managed by hr admin (read)" ON public.user_roles
  FOR SELECT TO authenticated USING (public.has_org_permission('roles.assign'));

DROP POLICY IF EXISTS "HR admins manage shift settings" ON public.work_shift_settings;
CREATE POLICY "HR admins manage shift settings (read)" ON public.work_shift_settings
  FOR SELECT TO authenticated USING (public.has_org_permission('policies.manage'));

-- ---------------------------------------------------------------------------
-- 5. role_permissions (DB-23): the grant matrix is visible to roles.assign holders, and each
--    signed-in user sees the rows for the roles they hold. The permissions catalogue stays open.
--    has_org_permission() and can() are SECURITY DEFINER, so they still read the whole table.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "role permissions readable" ON public.role_permissions;
CREATE POLICY "role permissions readable by roles.assign holders or own roles" ON public.role_permissions
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission('roles.assign')
    OR role_key IN (
      SELECT ur.role::text FROM public.user_roles ur WHERE ur.user_id = auth.uid()
    )
  );

-- ---------------------------------------------------------------------------
-- 6. Trigger functions (DB-21): no role needs EXECUTE on them. The trigger still fires.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prorettype = 'trigger'::regtype
      AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
  END LOOP;
END $$;

-- Invoker functions with no fixed search_path get one (DB-21).
DO $$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind = 'f' AND NOT p.prosecdef AND p.proconfig IS NULL
      AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = public', f.sig);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 7. Payslip-file helper (DB-20): the answer depends on the caller's session, never on an id the
--    caller supplies. The storage policy passes auth.uid(), so behaviour for signed-in users is
--    unchanged.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_access_payslip_file(_user_id uuid, _object_name text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  -- _user_id is accepted for signature compatibility only. Ignoring it stops a caller from
  -- probing another user's payslip existence.
  IF v_uid IS NULL OR _object_name IS NULL THEN
    RETURN false;
  END IF;

  IF public.has_role(v_uid, 'hr_admin') THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.payslips p
    JOIN public.payroll_runs r ON r.id = p.payroll_run_id
    JOIN public.employees e ON e.id = p.employee_id
    WHERE e.user_id = v_uid
      AND r.status = 'published'
      AND _object_name = p.employee_id::text || '/' || p.payroll_run_id::text || '.pdf'
      AND public.alumni_access_active(e.id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.can_access_payslip_file(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_payslip_file(uuid, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Employees DELETE guard (DB-18). A hard delete is refused while any CASCADE, RESTRICT or
--    NO ACTION foreign key still points at the employee, so history is never removed silently.
--    The refusal names the table. Offboarding is the supported path.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_employee_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  v_found boolean;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f'
      AND c.confrelid = 'public.employees'::regclass
      AND c.confdeltype IN ('a', 'c', 'r')
      AND array_length(c.conkey, 1) = 1
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE %I = $1)', r.tbl, r.col)
      INTO v_found USING OLD.id;
    IF v_found THEN
      RAISE EXCEPTION 'employee % is still referenced by % and cannot be deleted; offboard the employee instead',
        OLD.id, r.tbl
        USING ERRCODE = '23503';
    END IF;
  END LOOP;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_employee_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS employees_delete_guard ON public.employees;
CREATE TRIGGER employees_delete_guard
  BEFORE DELETE ON public.employees
  FOR EACH ROW EXECUTE FUNCTION public.guard_employee_delete();
