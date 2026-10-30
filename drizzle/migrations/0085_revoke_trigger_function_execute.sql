-- -----------------------------------------------------------------------------
-- 0085. Trigger functions added in 0082 and 0084 were callable by anon and
-- authenticated through PUBLIC. They only run as triggers, so no browser role
-- has a reason to call them directly. The function-exposure invariant
-- (tests/integration/real-db-function-exposure.test.ts) allows anon only
-- signup_open.
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.guard_payroll_run_transition() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_payslip_finalized() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_payroll_override_finalized() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_fnf_settlement_second_person() FROM PUBLIC, anon, authenticated;
