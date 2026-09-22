# Audit offboarding, leave cleanup and F&F settlement sequencing

Type: research
Status: resolved
Blocked by: none

## Question

Does the offboarding sequence behave correctly? Trace: exit/LWD recording → open leave auto-withdrawal + pending request rejection (offboarding impact checklist promises) → auth deactivation → Offboarding Lifecycle State progression (`active` → … → `settled_and_archived`) → F&F Settlement (prorated salary, leave encashment, notice shortfall, recoveries) → Recovery Demand Notice on negative net → Departmental Clearance gates on disbursement. Look for: cleanup promised by the checklist UI but not enforced server-side, F&F computable while leave requests still pending, states reachable out of order, LWD mis-set allowing post-exit attendance.

## Answer

### F1 — HIGH: The offboarding leave cleanup never fires (filters on a value that doesn't exist)

`finalizeAndSettleFnf` (`src/lib/fnf.functions.ts:713-718`) "auto-cancels pending leave" with `.eq("status", "applied")` — but `"applied"` is a `visible_status` value; `leave_requests.status` is only ever `pending | approved | rejected | withdrawn` (see `approval.ts`). The update matches **zero rows, always** — a silent no-op. The offboarding impact checklist's promised cleanup (open leave auto-withdrawal) never happens: settled-and-archived alumni keep pending leave requests indefinitely, and any attendance entries attached to them keep showing "Applied" in grids and run blockers (pending-leave blockers then hard-block future payroll runs for teams that include the ex-employee's teammates). Even the intended query is incomplete: it updates `status` directly without `syncRequest`, so `visible_status` and the mirrored `attendance_entries.approval_state` would have stayed stale anyway.

### F2 — MEDIUM: Lifecycle states are reachable out of order

`saveFnfDraft` unconditionally sets `offboarding_status: "settlement_drafted"` and `finalizeAndSettleFnf` only refuses when the settlement is already `settled` — nothing verifies the settlement is a `draft`, that clearance checkpoints are resolved, or that the current status is a valid predecessor. The glossary defines a strict progression (`active → notice_period → clearance_pending → settlement_drafted → settled_and_archived`), but `initiateOffboarding` can also be re-run to reset a settled employee's row back to `notice_period`/`clearance_pending` (its upsert re-scaffolds the settlement as `status: "draft"` while the employee row flips backward) — deactivating/deactivating cycles that corrupt the lifecycle state machine.

### F3 — MEDIUM: Disbursement gating is advisory only

`CONTEXT.md` says clearance sign-offs are "required … before final settlement funds are locked and disbursed", but `finalizeAndSettleFnf` never checks `fnf_clearances` — pending checkpoints don't block settling. The UI shows clearance status; the server doesn't enforce it. Combined with F2, an HR can settle with all clearances pending. (Deliberate friction for publishing _payroll_ exists; none exists here.)

### F4 — LOW: `initiateOffboarding` computes the notice-period status from server-UTC today

`new Date().toISOString().slice(0,10)` (`fnf.functions.ts:~278`) instead of `getTodayInIst()` — same Operational Timezone convention violation family as ticket 02 F4; an LWD equal to "today" classifies differently at 00:00–05:30 IST.

### Verified sound

- **F&F math** (`fnf.ts` helpers): notice shortfall/recovery with waiver, gratuity (min-years, statutory cap, 15/26 multiplier), leave encashment (wage basis + configurable divisor), proration checks finalized/published runs for the exit month to avoid double-paying (skips prorated salary if a locked slip already covers LWD), and Recovery Demand Notice renders a clear "OUTSTANDING COMPANY RECOVERY DUE" state — all coherent.
- **Alumni Vault gating**: `isAlumniAccessActive(lwd, alumni_portal_days)` + route-level `ALUMNI_ALLOWED` allowlist + `getMyFnfSettlement` expiry flag — consistent.
- **Settlement lock**: `status: "settled"` + `settled_at`, audit log recorded; `active: false` + `exit_date` = LWD on settle.
