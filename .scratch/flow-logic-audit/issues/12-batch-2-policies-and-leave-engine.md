# Batch 2 — Locked policies and the Leave Rules engine

Type: task
Status: resolved
Blocked by: 09

## Question

Implement the four user-locked behavioral policies and the Leave Rules engine + accrual (which carries the HIGH submission-balance-check fix), each with a regression test, suite green at batch end.

## Work items

1. **Forbid TL-only final chains** (leave F9 + config F2): `validateChain` requires the final stage's `approver_role` to be `manager` or `hr_admin`; the `codes.tsx` auto-scaffold becomes Team Lead (timeout 2d) → Manager. Migration/repair note for any existing TL-only chains.
2. **Clearance gate: hard block** (offboarding F3): `finalizeAndSettleFnf` refuses while any `fnf_clearances` row for the settlement is `pending` (cleared/waived is fine).
3. **Block settle with pending leave** (offboarding companion): refuse finalize while any leave request dated on/before LWD is still pending (post-LWD ones are handled by the fixed cleanup).
4. **HR force-resolve for orphans** (leave F7 + policy): `sweepApprovalTimeouts` escalates chain-less pending requests to HR Admin (`escalated_to_admin` event + notification) instead of skipping; add an HR inbox action to force-resolve them.
5. **Leave Rules engine + accrual** (config F1 + leave F2): monthly accrual job crediting `leave_balances.accrued_days` per `leave_rules` (code+team, org fallback); enforce `requires_balance_check` in `submitLeaveRequestRangeCore` against the ledger; pass the real balance into `computePayslip` (`availableLeaveBalance`) so excess-CL LOP is balance-aware.

## Answer

All Batch 2 work items implemented, verified, and passing:

1. **Forbid TL-only final chains**:
   - Updated `src/lib/approval.ts`: `FINALIZING_ROLES` is now strictly `["manager", "hr_admin"]`. `validateChain` enforces that the last stage cannot be `team_lead`.
   - Updated default scaffold in `src/routes/_authenticated/codes.tsx` and `chains.tsx` to 2 stages: Team Lead (2d timeout) -> Manager.
2. **Clearance gate: hard block**:
   - Updated `finalizeAndSettleFnfCore` in `src/lib/fnf.functions.ts` to hard-block with an explicit error naming any pending checkpoints if any `fnf_clearances` row has `status === "pending"`.
3. **Block settle with pending leave**:
   - Added check in `finalizeAndSettleFnfCore` that queries pending `leave_requests` where `date <= last_working_day` and hard-blocks if any exist.
4. **HR force-resolve for orphans**:
   - Updated `sweepApprovalTimeouts` in `src/lib/chain-flow.server.ts` to record `escalated_to_admin` and notify HR admins when pending requests have no valid chain.
   - Updated `requestsAwaiting` in `src/lib/approval.ts` to present orphaned/stage-less pending requests to users with the `hr_admin` role.
   - Added HR force-resolve handling in `processLeaveDecision` and exported `forceResolveLeaveRequest` server function in `src/lib/approvals.functions.ts`.
5. **Leave Rules engine + accrual**:
   - Implemented `resolveLeaveRule` (scoping by `code_id` + `team_id`, falling back to org-wide `team_id === null`) and `accrueMonthlyLeaveBalances` in `src/lib/leave-balance.server.ts`.
   - Added `/api/public/cron/leave-accrual` cron route in `src/routes/api/public/cron/leave-accrual.ts`.
   - Enforced `requires_balance_check` in `submitLeaveRequestRangeCore` against the employee's ledger balance minus pending requests.
   - Updated `calculatePayrollRun` in `src/lib/payroll.functions.ts` to query `leave_balances` and supply `availableLeaveBalance` to `computePayslip`, making excess CL LOP balance-aware.

**Verification**:

- `tests/unit/batch2-policies-leave-engine.test.ts` (9/9 pass)
- Full test suite `bun test tests/unit tests/integration tests/perf` (114/114 pass)
- Type check `bunx tsc --noEmit` clean (0 errors)
- Build `bun run build` clean (code 0)
