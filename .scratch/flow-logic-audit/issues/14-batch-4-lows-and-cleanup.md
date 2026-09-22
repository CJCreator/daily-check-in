# Batch 4 — LOW fixes and cleanup

Type: task
Status: closed
Blocked by: 09

## Question

Implement the LOW findings and cleanup, then run the whole-sweep verification.

## Work items

1. **Cron telemetry separation** (sweep F2): manual sweeps log under a distinct `job_name` (e.g. `approval_timeouts_manual`) so scheduled-run health isn't conflated with user traffic.
2. **IST today in `initiateOffboarding`** (offboarding F4): `getTodayInIst()` instead of UTC slice.
3. **Single-source nav/reachability** (nav F3): derive `canReachPath` from the nav model (or a shared route-classification table) so a new nav item can't silently redirect.
4. **Resend invitation affordance** (nav F4): "Pending first login" chip in `EmployeeProfileDialog`/`onboard.tsx` gains a resend-invitation action.
5. **Delete `HomeHero.tsx`** (attendance F5, user decision: delete) — alumni rely on My Payslips + Profile.
6. **Whole-sweep verification**: full `bun test tests/unit tests/integration tests/perf` suite, `tsc --noEmit`, `bun run build`; verify verb-matched feedback symmetry and StatusChip conventions on every touched UI surface (CONTEXT.md); confirm no regression in prior maps' behavior.

## Answer

### Implemented:

1. **Cron Telemetry Separation**: Manual `sweepApprovalTimeouts` execution records audit log and `cron_job_runs` with `job_name: "approval_timeouts_manual"` while scheduled cron uses `"approval_timeouts_sweep"`.
2. **IST today in `initiateOffboarding`**: Converted `new Date().toISOString().slice(0, 10)` to `getTodayInIst()`.
3. **Single-source Nav / Reachability**: `canReachPath(path, roles, options)` now derives allowed top-level and auxiliary paths directly from `getNavForRole(roles, options)`. Subpaths and detail views are allowed if their parent section is in the user's nav. Alumni restricted strictly to `["/my-payslips", "/profile"]`.
4. **Resend Invitation Affordance**:
   - Added `resendInvitation` server function in `src/lib/employee.functions.ts` checking authorization (HR Admin or employee's manager), validating that employee is in pending state (`user_id` is null or `is_active` is false), sending invite email via Supabase Auth Admin `inviteUserByEmail`, and auditing the action.
   - Added "Resend Invite" button beside "Pending first login" StatusChip in `src/routes/_authenticated/onboard.tsx` and in `src/components/EmployeeProfileDialog.tsx`.
5. **Deleted Dead Code**: Removed unreferenced legacy `src/components/home/HomeHero.tsx`.
6. **Unit Tests**: Added `tests/unit/batch4-lows-cleanup.test.ts` (7 passing assertions covering regular employees, team leads, managers, hr_admin, alumni, and skip-level managers).

### Verification:

- Tests: 130 passing across 21 test files (`bun test tests/unit tests/integration tests/perf`).
- TypeScript: 0 errors (`bunx tsc --noEmit`).
- Production Build: Succeeded in 1.91s (`bun run build`).
