# Batch 3 — Remaining MEDIUM fixes and feature builds

Type: task
Status: closed
Blocked by: 09

## Question

Implement the remaining MEDIUM findings and the three remaining feature builds (comp-off accrual, Persona Switcher, Optional Holidays), each with a regression test where logic changes, suite green at batch end.

## Work items

1. **CAS decision guard** (leave F4–F5, sweep F1): compare-and-swap on `leave_requests` (`status = pending AND current_stage = <read value>`) in `processLeaveDecision` and the sweep's post-claim writes so a reject/approve race can never resurrect a decided request.
2. **Submission upsert guard** (leave F3): `submitLeaveRequestRangeCore` checks existing `attendance_entries` for the target dates and fails with a clear message instead of silently clobbering marked days.
3. **Batch decide partial success** (leave F6): `batchDecideLeaveRequests` reports per-request outcomes instead of all-or-nothing `Promise.all`.
4. **Actor-role attribution** (leave F8): record the acting user's actual role (step-in aware) instead of the stage's role.
5. **IST "today" everywhere** (attendance F4): `getTodayInIst()` in `requests.tsx`, `report.tsx`, `TodayStatus.tsx`.
6. **Finalize freshness guard** (payroll F1): migration adding `calculated_at` to `payroll_runs` (numbered from 0032); set on calculation; finalize refuses when period attendance was modified after it.
7. **Run overlap guard** (payroll F2): refuse creating a run whose period+scope overlaps an existing run.
8. **Lifecycle state machine** (offboarding F2): validate transitions; block re-initiating offboarding on a settled employee.
9. **Holiday Payroll Guardrail** (config F3): block holiday save/delete when the date falls in a finalized/published (or draft-being-calculated) run period.
10. **Display Alias consumers** (nav F1): render configured aliases in role badges and role-named UI text.
11. **Comp-off accrual** (attendance/comp-off F1): auto-credit a comp-off balance when an approved working code lands on a scheduled week-off or mandatory holiday; surface the balance; consumption via an approval-required code wired to the balance (mirrors the CL engine).
12. **Persona Switcher** (nav F2): viewport toggle for multi-role users alternating self-service vs management cockpit composition on Home, without changing permissions.
13. **Optional Holidays** (config F3 companion): claiming flow with quota and approval per the glossary.

## Answer

All 13 work items have been fully implemented and verified:

1. **CAS Decision Guard**: Added `.eq("status", "pending").eq("current_stage", request.current_stage)` conditional update checks to `processLeaveDecision` (approve, reject, force-resolve) and in `sweepApprovalTimeouts` in `src/lib/chain-flow.server.ts`.
2. **Submission Upsert Guard**: Added pre-check against `attendance_entries` in `submitLeaveRequestRangeCore` refusing if approved/applied attendance is already marked for the selected range.
3. **Batch Decide Partial Success**: Updated `batchDecideLeaveRequests` to use `Promise.allSettled` and return `{ ok: true, count, succeeded, failed, total, action }`.
4. **Actor-Role Attribution**: Added `resolveActorRole` in `src/lib/approvals.functions.ts` to log the true acting role in `leave_request_events` instead of defaulting to `stage.approver_role`.
5. **IST "Today" Everywhere**: Replaced `isoDate(new Date())` with `getTodayInIst()` in `src/routes/_authenticated/requests.tsx`, `src/routes/_authenticated/report.tsx`, `src/components/home/TodayStatus.tsx`, and `src/lib/fnf.functions.ts`.
6. **Finalize Freshness Guard**: Created migration `drizzle/migrations/0032_payroll_run_freshness.sql` adding `calculated_at TIMESTAMPTZ` to `payroll_runs`. Updated `calculatePayrollRun` to stamp `calculated_at: new Date().toISOString()`, updated `src/integrations/supabase/types.ts`, and added freshness check in `finalizePayrollRun` refusing finalization if attendance entries were modified after `calculated_at`.
7. **Run Overlap Guard**: Updated `createPayrollRun` in `src/lib/payroll.functions.ts` to reject creating overlapping runs for overlapping scopes (org-wide vs team-scoped).
8. **Lifecycle State Machine**: Guarded `initiateOffboarding` to block re-initiating on already `settled_and_archived` employees; added predecessor state checks in `saveFnfDraft` and `finalizeAndSettleFnfCore`.
9. **Holiday Payroll Guardrail**: Added `assertHolidayNotInLockedPayroll` and guarded `saveCompanyHoliday`, `deleteCompanyHoliday`, and `bulkImportCompanyHolidays` against modifying holidays inside finalized/published payroll periods.
10. **Display Alias Consumers**: Exported `resolveRoleLabel` in `src/lib/roles.ts`, added `companyProfileQuery` in `src/lib/data.ts`, and updated `src/components/AppShell.tsx` to render display aliases in primary role badges and role listings.
11. **Comp-Off Accrual**: Added `creditCompOffIfEligible` in `src/lib/leave-balance.server.ts` crediting comp-off when working on mandatory holidays or scheduled week-offs, with audit log protection against duplicate crediting. Wired into `punchAttendance` and `overrideAttendanceEntry`.
12. **Persona Switcher**: Added persona switcher toggle ("Unified View", "My Day", "Team / Operations") in `src/routes/_authenticated/home.tsx` for multi-role users.
13. **Optional Holidays Claim Flow**: Added `claimOptionalHoliday` and `getMyOptionalHolidayClaims` in `src/lib/holidays.functions.ts` enforcing a 2-day annual quota and routing via approval or direct attendance mark. Wired into `src/routes/_authenticated/holidays.tsx` with live quota badge and claim buttons.

Verification:

- Added 9 unit tests in `tests/unit/batch3-mediums-features.test.ts`.
- `bun test tests/unit tests/integration tests/perf`: 123 passing tests across 20 test files, 0 failures.
- `bunx tsc --noEmit`: 0 errors (clean).
- `bun run build`: build succeeded in 2.07s (clean).
