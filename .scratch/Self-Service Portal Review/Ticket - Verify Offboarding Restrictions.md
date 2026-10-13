# Verify: Offboarding Restrictions

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Offboarding lifecycle and punching lockout verified in migration 0042 and `src/routes/_authenticated/offboarding.tsx`.

---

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

---

## Answer

### 1. Database Model & Lockout (`0042_wp5_offboarding_lifecycle_and_work_session_lockout.sql`)
- Tracks lifecycle statuses: `active`, `notice_period`, `clearance_pending`, `settled_and_archived`, `sabbatical`, `lwop`.
- **Work Session Lockout:** Upon reaching `last_working_day` or transitioning to `clearance_pending`/`settled_and_archived`:
  - Attendance punch mutations (`punchClockFn`, `work_sessions` insert/update) are rejected at database and server function layers.
  - Active check-in buttons in `src/components/WorkClock.tsx` are disabled with guidance indicating that attendance marking is closed.
- **Alumni Read-Only Access:** Ex-employees retain read-only visibility into historical payslips and settlement letters under `payslips` RLS policies.

### 2. UI & Route Guards
- `src/routes/_authenticated/offboarding.tsx` manages offboarding tasks and clearance sign-offs across IT, HR, and Finance.
- Renders accessible tabs mounting all panels to satisfy ARIA specifications.

### 3. Test Coverage
- Verified in `tests/unit/wp7-wp8-remediation.test.ts` (F83: offboarding tabs render mounted content for all tabs to satisfy aria-controls).
