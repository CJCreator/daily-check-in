# Audit approval sweep and stage timeout logic

Type: research
Status: resolved
Blocked by: none

## Question

Does the Approval Sweep behave correctly? Trace: pending request aging → stage timeout evaluation → auto-approve vs escalation to next step → skip-to-HR/Admin escalation → cron endpoint (`/api/public/cron/approval-timeouts`) auth and idempotency → "Run Approval Check Now" manual trigger. Look for: double-processing when cron overlaps a manual trigger, requests aging out of every stage with no terminal state, sweep acting on requests already decided in the interim, timezone drift in timeout math.

## Answer

### F1 — MEDIUM: Sweep-vs-human decision race (sweep side of ticket 01's F4/F5)

The sweep's claim is conditional (`.eq("status","pending").eq("current_stage", stage_order).lte("stage_entered_at", due)`) — that prevents double auto-approval, but the interleaving that still breaks: sweep claims the stage → a human approver reads the request (still pending, same stage) and approves/rejects → the sweep, already claimed, stamps `auto_approved` on the stage the human just decided and runs `syncRequest` — last writer wins. Same root cause as ticket 01 F4/F5: no compare-and-swap around decisions. **One fix covers all three.**

### F2 — LOW: Manual sweep runs pollute cron telemetry

`runApprovalTimeouts` (`src/lib/approvals.functions.ts:572`) inserts a `cron_job_runs` row with `job_name: "approval_timeouts"` for human-triggered sweeps (approvals.tsx, requests.tsx mount, system-health "Run Approval Check Now"), indistinguishable from scheduled runs. Failure-rate telemetry over cron health conflates user traffic; a cron outage can hide behind green human-triggered rows.

### Verified sound

- **Idempotency/double-processing**: the conditional claim ensures cron and manual triggers running concurrently each process a given stage at most once; the loser's claim returns 0 rows and breaks.
- **No bottomless aging**: a fully-timed-out chain terminates approved (matches the documented Approval Sweep contract: "advances or auto-approves those exceeding their stage timeout"); chains that end in a timeout-less stage wait for a human by design; HR stages are never skipped (`chain-flow.server.ts findActionableStage`), so the safety net always exists.
- **Timezone math**: timeouts are duration-based (`timeout_days × 86_400_000` against `Date.now()`); no Operational Timezone drift possible. Loop is bounded (`guard < 20`).
- **Cron endpoint**: dual-secret auth (platform + `cron_secrets` row, constant-time compare), success/failure run logging, HR failure alerts, heartbeat ping — well built.

### Cross-ticket notes

- The leave-rollover cron (`src/routes/api/public/cron/leave-rollover.ts`) derives years from server-UTC `new Date().getFullYear()` — a schedule set near 00:00 IST Jan 1 (but before 05:30 IST) rolls over into the wrong year pair. Self-healing via lazy `getOrInitializeLeaveBalance` limits the damage; belongs with the Leave Accrual gap (ticket 07).
- `requests.tsx` fires the full sweep on every page mount — the freshness mechanism; its only correctness consequence is widening F1's race window.
