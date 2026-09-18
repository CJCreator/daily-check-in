-- 0029: Revoke sensitive salary column privileges from authenticated role
-- Enforces that base_salary is strictly inaccessible over direct client queries,
-- aligning with the intended security model where base salary is managed exclusively
-- via trusted server functions (payroll.functions.ts, bulk-salaries.functions.ts).

REVOKE SELECT (base_salary), INSERT (base_salary), UPDATE (base_salary)
  ON public.employees FROM authenticated;

REVOKE SELECT (base_salary), INSERT (base_salary), UPDATE (base_salary)
  ON public.employees FROM anon;

GRANT ALL ON public.employees TO service_role;
