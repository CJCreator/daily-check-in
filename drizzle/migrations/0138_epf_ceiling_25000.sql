-- 0138: EPF wage ceiling ₹25,000 from 17 September 2026 (S.O. 5109(E)).
--
-- The ceiling is worked out in code by pay period (src/lib/epf-ceiling.ts). A configured
-- pf_wage_ceiling of 15000 or 25000 means "follow the law by date"; 0 means PF on full basic;
-- any other value is a company choice for EPF wages (EPS is still capped by law).
--
-- This migration only changes the default for new salary_rules rows and documents the column.
-- Existing rows are left alone on purpose: older payroll runs without a frozen snapshot read the
-- live row, and rewriting 15000 to 25000 would change their working papers. Code works the same
-- before and after this migration, because 15000 and 25000 mean the same thing.
--
-- Rollback:
--   ALTER TABLE public.salary_rules ALTER COLUMN pf_wage_ceiling SET DEFAULT 15000;

ALTER TABLE public.salary_rules
  ALTER COLUMN pf_wage_ceiling SET DEFAULT 25000;

COMMENT ON COLUMN public.salary_rules.pf_wage_ceiling IS
  'PF wage ceiling in INR. 15000 or 25000 = follow the statutory ceiling by pay period (₹15,000 before 17 Sep 2026, ₹25,000 from then). 0 = PF on full basic. Other values = company ceiling for EPF wages; EPS and EDLI stay capped by law.';
