# CheckInDaily — latest-change review and enhancement plan

## Scope and verified baseline

Reviewed the October 20 refactor (`8371540`) and the following managed update (`1cc87f0`) against their parents. This is a review and approval proposal only: no app code, database records, dependencies, permissions, or deployment have been changed.

- **26 focused tests passed** across the seven files added by the refactor.
- The current preview landing page and sign-in screen render without browser page errors.
- `/api/public/health` returned HTTP 200 with server and database both up.
- The refactor genuinely connects shared approval authority, payroll lifecycle checks, and Work Session derivation to their live callers. Keep those improvements.
- No current build result was available in the telemetry files. Public-page checks and focused tests do **not** establish that every signed-in role journey or production build works. No live payroll, leave, or attendance records were changed during this review.

## Confirmed findings

### 1. New regression: valid bulk attendance edits can be blocked

**Priority: High · Effort: Small**

The new payroll-lock helper checks every selected employee against every selected date, rather than the employee/date pairs actually being edited. For example, editing A in February and B in January can be rejected because A has a locked January payslip—even though A's January attendance was never selected.

**Evidence:** `src/lib/approvals.functions.ts:1261–1265`; `src/lib/attendance-correction.server.ts:154–162`. The parent implementation iterated actual submitted entries.

**User cost:** HR cannot complete legitimate mixed-person, mixed-period corrections.

### 2. Approval, attendance, and leave balances can disagree after a failed write

**Priority: High · Effort: Medium/Large · Inherited gap retained by extraction**

The new leave module updates request status before separately writing the event, synchronizing attendance, and consuming/restoring the balance. Several event and attendance writes ignore returned errors. If balance consumption throws after approval, the request is already resolved, so an ordinary retry cannot complete the missing work. The scheduled approval sweep still has its own resolution sequence rather than using the new module.

**Evidence:** `src/lib/leave-approval.server.ts:323–358, 393–439`; `src/lib/chain-flow.server.ts:30–80, 272–310`; `src/lib/attendance-correction.server.ts:78–108`.

**User cost:** an approval can appear complete while attendance, audit history, or remaining leave is wrong; payroll then receives inconsistent inputs.

### 3. Configured leave day weights are not consistently used

**Priority: High · Effort: Medium · Inherited gap**

Approval consumption and restoration read only a code's short name and use its built-in weight. Payroll reads the configured `day_weight`. A custom half-day code can therefore deduct one day from the leave ledger while payroll counts half a day.

**Evidence:** `src/lib/leave-approval.server.ts:58–98`; `src/lib/attendance.ts:94–105`; `src/lib/payroll.functions.ts:655–661`. The timeout path duplicates the short-code lookup at `src/lib/chain-flow.server.ts:287–303`.

**User cost:** leave balances and payable days can disagree for customized codes.

### 4. Multi-punch support is not carried through daily summaries

**Priority: Medium · Effort: Medium · Inherited gap**

The shared derivation correctly handles one Work Session, but the HR daily dashboard and scheduled sweep collapse multiple sessions into a single map entry per employee/day. The surviving session depends on row order, not a daily aggregation.

**Evidence:** `src/lib/departments.ts:216, 260–266`; `src/lib/worktime.server.ts:208–210, 269–270`.

**User cost:** split-shift staff can have incomplete reported hours, and an open session can be overlooked by automatic checkout. Sharing the single-session helper alone does not solve this.

### 5. Timekeeping and Work Patterns remain disconnected from payroll

**Priority: Medium · Effort: Large · Inherited integration gap, not a new regression**

`getTimekeepingSummary` exists, including overtime/night calculations, but has no production caller outside its own module. Payroll still passes attendance codes and day counts directly to `computePayslip`, whose contract has no timekeeping input. Employee Work Patterns likewise have no consuming production code; payroll derives rest days solely from salary-rule Week-Off Patterns.

**Evidence:** `src/lib/worktime.ts:623–690`; `src/lib/payroll.functions.ts:736–759, 800–817`; `src/lib/payroll.ts:445–479`; source-wide references to `WorkPattern` and `getTimekeepingSummary`.

**User cost:** configured work patterns and hour calculations do not influence payroll. A compressed-week rest day can be treated as unmarked Loss of Pay under an incompatible salary-rule schedule.

**Important:** do not silently enable overtime/night pay or change existing wages as part of a cleanup. These are separately approved functional changes.

### 6. The extracted boundaries remain weakly typed and partly oversized

**Priority: Medium · Effort: Medium · Inherited pattern**

New server modules still use `Db = any`, and leave workflow dependencies use `FlowFns = any`. Payroll remains approximately 1,655 lines and approval server actions approximately 1,704 lines. Their new helpers are useful, but database orchestration, rule mapping, lifecycle operations, exports, and notifications still share large files.

**Evidence:** `src/lib/leave-approval.server.ts:16–17`; `src/lib/attendance-correction.server.ts:6`; `src/lib/approval-authority.server.ts:8`; `src/lib/cron-job.server.ts:17`; current payroll/approval action files.

**User cost:** incorrect database field names and incomplete refactors are easier to miss, making later changes slower and riskier.

### 7. New tests do not establish successful approval integration

**Priority: High as a prerequisite · Effort: Medium**

All four tests in the new leave-module suite cover early rejection paths: empty rejection reason, missing batch requests, missing override request, and missing withdrawal request. Passing them does not prove final approval writes attendance and consumes leave, cancellation restores it, or a failed write leaves a recoverable state. Other existing suites may cover adjacent behavior; this finding is specifically about the new module's test coverage.

**Evidence:** `tests/unit/leave-approval.test.ts:16–84`. The new Work Session suite verifies a single open session, a single closed session, and a cap—not daily multi-punch aggregation.

**User cost:** the highest-impact integration mistakes can survive a green focused test run.

## Ordered implementation plan

Each step ends with targeted tests and a signed-in preview check before starting the next. Use isolated test data, never actual payroll or employee records for destructive checks. Preserve the Phase 1 attendance landing page and existing role-based navigation throughout.

### Step 1 — Fix the newly introduced bulk-edit regression

- Change the lock helper to accept actual employee/date pairs while retaining batched reads.
- Update all callers consistently; preserve legitimate finalized/published-period locks.
- Add regression cases for mixed employees/months, a genuinely locked pair, and unrelated locked periods.

**Acceptance:** valid mixed-period edits succeed; requested locked pairs remain blocked; a signed-in HR report edit reads back correctly. **Effort: Small.**

### Step 2 — Establish integration tests and explicit write outcomes

- Add successful approve/advance/reject/withdraw/override cases around the extracted modules using existing test infrastructure.
- Inject failures in event, attendance, balance, and accrual writes; distinguish committed business work from optional notification/history failures.
- Check required database-write errors instead of returning apparent success.
- Keep notification or monitoring failure from encouraging a duplicate business action.

**Acceptance:** each successful command has consistent request, attendance, event, and balance results; injected failures are visible and recoverable. Verify one complete employee-to-approver journey in the preview. **Effort: Medium.**

### Step 3 — Complete the leave module boundary and ledger consistency

- Consolidate manual decisions, timeout completion, withdrawal, and superseding behavior behind one resolution contract.
- Introduce a transactional, idempotent database operation for the coupled state changes; retain existing roles, workflow states, and audit actions.
- Resolve configured day weights once and use them consistently for consumption, restoration, and payroll inputs.
- Preserve existing wage rules; this step fixes persistence and configuration consistency, not compensation policy.

**Acceptance:** competing decisions commit once; retries do not double-consume or double-restore; a custom half-day code consumes/restores 0.5 day; manual and scheduled completion yield equivalent records. Check request status, attendance, and balance through signed-in screens. **Effort: Medium/Large.**

### Step 4 — Finish daily multi-punch aggregation

- Add a daily aggregation layer over the existing single-session derivation.
- Use it in HR summaries and timekeeping displays; have the scheduled sweep inspect every open session rather than whichever map entry survives.
- Define and enforce the configured daily cap at the daily boundary without rewriting raw punches.

**Acceptance:** two split-shift sessions retain both intervals and their breaks; changing input row order does not change the result; every due open session is handled; displayed totals match stored data. Check employee and HR views with isolated split-shift data. **Effort: Medium.**

### Step 5 — Tighten types and finish behavior-preserving extraction

- Replace `any` database/workflow boundaries with the generated database client types and narrow command/result interfaces.
- Split payroll orchestration from input collection and document/export handling, keeping server actions as small adapters.
- Consolidate duplicate rule-row mappings and resolution helpers; delete superseded implementations only after checking references.
- Record module-boundary decisions in `AGENTS.md` during implementation.

**Acceptance:** existing calculations and response shapes are unchanged; targeted regression suites pass; the automatic build is clean; employee, approver, and HR preview journeys still work. No wholesale rewrite. **Effort: Medium.**

### Step 6 — Separately approve timekeeping-to-payroll functionality

- First characterize current attendance-based payroll and resolve effective-dated employee Work Patterns with salary-rule fallback.
- Connect TimekeepingSummary initially for reconciliation warnings, without changing pay.
- Propose hour-based earnings/overtime/night premium policy separately before activating compensation changes; preserve old run snapshots and historical payslips.

**Acceptance:** scheduling respects effective dates, missing punches appear as actionable reconciliation warnings, and existing attendance-based amounts remain identical until a new policy is explicitly enabled. Verify calculate → review → finalize → publish using isolated payroll data. **Effort: Large; separate functional approval gate.**

## Security and review limitations

Security is summarized only from the existing Security scan; no independent security review was performed. Results dated October 9 are marked out of date: two warnings concern company profile/work-shift read rules, and three informational findings concern holiday/code reads and branding-file listing. No recent deep-scan results were returned. **Run a fresh deep scan from the Security tab before assessing the latest refactor's security.** Do not change shared-data access or update dependencies merely to clear these findings without reviewing the intended audience and obtaining approval.

This review did not establish production deployment state, live migration parity, or every authenticated role journey. Old audit claims—such as missing payroll snapshots—were not carried forward without checking: current `RuleSnapshot` already includes code treatments, leave rules, and company profile fields.

## Approval scope

Approve Steps 1–5 for staged hardening, with each step verified before proceeding. Step 6 is a separate functional proposal, not permission to alter payroll amounts. No publishing, package updates, or access-rule changes are included.
