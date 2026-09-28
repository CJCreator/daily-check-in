## Question

How do we verify **employees on extended leave/offboarding with restricted portal access**?

**Acceptance criteria to verify**:

- Extended leave (maternity, sabbatical, medical): portal read-only? full access?
- Offboarding (notice period): can view past payslips, submit final claims?
- Alumni (post-exit): portal access to past payslips + settlement letter only
- Access revocation timeline: immediate on exit? grace period?
- `employees.offboarding_status` and `alumni_access_active` flags respected

**Verification approach needed**:

- `employees` table: `offboarding_status`, `alumni_access_active`, `last_working_day`
- RLS policies referencing these flags
- `fnf.functions.ts` (full and final settlement) portal access
- UI: route guards in `_authenticated/route.tsx` or per-route
- Test: employee with `offboarding_status=notice_period` → what's accessible?
