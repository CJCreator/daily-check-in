# Audit leave request → chain routing → resolution flow

Type: research
Status: resolved
Blocked by: none

## Question

Does the full leave-request lifecycle behave correctly end to end? Trace: submission (single-day and multi-day batch via `submitLeaveRequestRange`) → balance check → Approval Chain resolution (new teams inheriting org default, missing Team Lead auto-skip, unassigned employee fallback to HR) → stage advancement (approve/reject/skip-level override) → balance deduction on approval vs restore on rejection/withdrawal. Look for: states a request can enter with no exit, double deduction, balances checked against stale data, approval actions recording wrong step, half-processed multi-day batches.

## Answer

### F1 — HIGH: Approved leave never deducts the leave-balance ledger

`recordLeaveConsumption` (`src/lib/leave-balance.server.ts:113`) has **zero callers** across the codebase (verified by search). Approving a leave request (manual, auto, or skip-level) never touches `used_days`. The only writer is HR's manual `updateLeaveBalance` (`src/lib/leave-balance.functions.ts:36`). Consequences: every balance surface (`system-health.tsx:358-369`, F&F encashment `fnf.functions.ts:450-458`) reads a permanently stale ledger — F&F leave encashment pays out unavailed leave computed from a ledger that never recorded consumption, i.e. systematic over-payment.

### F2 — HIGH: Submission never checks available balance

`submitLeaveRequestRangeCore` (`src/lib/approvals.functions.ts:64-118`) validates code availability, chain existence, date conflicts, and LWD — but never the employee's balance, despite `CONTEXT.md` defining balance-check enforcement as a Leave Rule property and "casual leave exceeding available balance" as Loss of Pay. Any quantity of paid leave can be requested and approved; the excess only surfaces later as unexplained LOP in payroll (`payroll.ts:7`), contradicting what the approver believed they approved.

### F3 — MEDIUM: Submission upsert silently clobbers an existing attendance entry

Step 4 of `submitLeaveRequestRangeCore` upserts `attendance_entries` with `onConflict: "employee_id,date"` (`approvals.functions.ts`, entry upsert), but the conflict pre-check queries only `leave_requests` (`pending`/`approved`), not `attendance_entries`. A day already marked Present (or overridden by a manager) is silently overwritten with the leave code + `approval_state: "applied"`.

### F4 — MEDIUM: Concurrent decision race can resurrect a rejected request

`processLeaveDecision` reads the request, validates stage, inserts the event, then updates with **no conditional guard** on `current_stage`/`status` (`approvals.functions.ts` decide section — contrast the sweep's conditional claim in `chain-flow.server.ts`). Interleavings: (a) reject lands after a stage-advancing approve → later `syncRequest(db, id, "pending")` from the in-flight approve overwrites the rejection; (b) two approvers act on the same stage → double advance / double event. Last writer wins.

### F5 — MEDIUM: The sweep can also resurrect rejected requests

`sweepApprovalTimeouts` selects pending requests, then claims by `.eq("status","pending").eq("current_stage", …)` (`chain-flow.server.ts` sweep loop). Between the select and the claim, an approver may have rejected the request: the claim's `.lte("stage_entered_at", due)` won't block that, so the sweep inserts `auto_approved` and can `syncRequest(..., "approved")` a request that was just rejected. Window is small but the sweep runs daily against everything pending.

### F6 — MEDIUM: Batch approval is all-or-nothing on error

`batchDecideLeaveRequests` runs `Promise.all` over `processLeaveDecision` (`approvals.functions.ts` batch handler). One request throwing — e.g. "already resolved" because a concurrent actor decided it, or a scoping failure on one target — rejects the whole batch, even though the other decisions actually committed. The inbox reports total failure while most requests were decided; retry then errors on "already resolved" for those.

### F7 — LOW: Requests whose chain vanishes have no exit

Submission hard-blocks when no chain exists, but chains can be edited/deleted after submission: `processLeaveDecision` then throws "This request's approval stage no longer exists" and `sweepApprovalTimeouts` `continue`s on `!request.chain_id` (`chain-flow.server.ts`). Neither path offers an HR force-resolve. The request pends forever.

### F8 — LOW: Step-in approvals mis-attribute the actor's role

`processLeaveDecision` records `actor_role: stage.approver_role` — when HR/Admin steps in on a Team Lead stage (allowed by `canActOnStage`), the immutable event log says Team Lead decided. `CONTEXT.md` requires "the explicit actor role preserved in the immutable audit history", and the RBAC map already fixed exactly this for the skip-level path (`overrideLeaveRequest` now records the actor's role). The step-in path was missed.

### F9 — DECISION NEEDED: TL-only chains auto-approve with no manager review

`FINALIZING_ROLES` includes `team_lead` (`approval.ts:23`), so `validateChain` accepts a single Team Lead stage — but the module's own comment ("A chain of team-lead stages alone can never produce an approved entry") states the opposite contract. Combined with stage-skip semantics, a TL-only chain + absent/deactivated TL → skip → no next stage → **auto-approved** with zero manager or HR review. Comment vs code disagree; intent belongs to ticket 09.

### Flow shapes verified sound

Chain pick (team-scoped → org default), leading-stage skip with `escalated_to_admin` fallback, `visible_status` recomputation from the event log, withdrawal of pending-only, LWD leave-cutoff, and the 90-day batch cap all behave as documented.
