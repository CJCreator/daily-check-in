# Wayfinder Map: Flows and logic are tight across the Attendance & Payroll app

Label: `wayfinder:map`

## Destination

Every user-facing workflow and logic path behaves correctly and consistently end to end: all found logical/user-flow defects are decided and specified, and their fixes are batch-implemented with a regression test per logic fix, verified by a green full suite.

## Notes

- **Trigger**: "finding all the logical and user flow issues in this app and making it better by ensuring all the flows and logics are tight and in proper way."
- **Method**: static audit only (no live probing). Findings must cite file/line evidence from the actual code, not generic advice. Breadth-first across all flow clusters first, deepen where defects cluster.
- **Relationship to prior maps**: excludes ground already audited by `.scratch/performance-audit/`, `.scratch/production-audit/`, and `.scratch/role-based-access/`. Their decisions are settled and are not re-opened; where a new finding touches one, reference it instead of re-deciding it.
- **In scope**: broken or wrong logic, inconsistent states, and flows violating the UX conventions documented in `CONTEXT.md`. Net-new UX redesign ideas are out.
- **Cadence (decided in charting)**: decide-all-then-batch-implement. Audit and decision tickets resolve first; fixes execute in one batch sweep (ticket 10), each logic fix carrying a regression test; `bun test tests/unit tests/integration tests/perf` must stay green.
- **Skills to consult**: `grilling` + `domain-modeling` for decision tickets; `research` for audit tickets. Use `CONTEXT.md`'s glossary vocabulary (Approval Chain, Loss of Pay, Payable Days, Comp-Off Credit, …) in all findings.
- **Execution note**: no subagent facility exists in this environment, so research tickets resolve inline in-session (the wayfinder research exception), one ticket file at a time.

## Decisions so far

<!-- the index: one line per closed ticket, enough to judge relevance, then zoom the link for the detail the ticket holds -->

- [Audit onboarding, navigation and persona flow consistency](issues/08-audit-boarding-navigation-persona.md): Nav/reachability verified consistent (union nav ⊆ canReachPath, deny-by-default); first-login, empty states, notifications all sound. Two documented-convention gaps: Display Alias is collected in Settings but consumed by zero rendering code (F1), and the documented Persona Switcher doesn't exist at all (F2) — plus a structural fragility note (F3) and a UX friction note (F4).
- [Grill findings and rank fixes](issues/09-grill-findings-and-rank-fixes.md): All 30 findings accepted; all four feature gaps to be built (leave rules engine + accrual, comp-off, persona switcher, optional holidays); four policies locked (no TL-only final chains, hard clearance gate, block settle with pending leave, HR force-resolve for orphans); HomeHero deleted; `calculated_at` freshness guard; fixes in severity batches (tickets 11–14), migrations numbered from 0032.
- [Audit configuration creation and rule interactions](issues/07-audit-config-creation-rules.md): Leave Rules are dead configuration — the admin UI writes `leave_rules` rows that zero logic reads (F1, high; no accrual job exists either), the auto-scaffold manufactures the TL-only chain trap from ticket 01 F9 (F2), and the documented Holiday Payroll Guardrail doesn't exist (F3). Sparse inheritance and statutory snapshot propagation verified sound.
- [Audit offboarding, leave cleanup and F&F settlement sequencing](issues/06-audit-offboarding-fnf-sequence.md): The offboarding checklist's promised leave cleanup is a silent no-op — it filters on `status = "applied"`, a value that only exists in `visible_status` (F1, high); lifecycle states are reachable out of order (F2); clearance sign-offs don't actually gate settlement (F3); F&F math and Alumni Vault gating verified sound.
- [Audit comp-off, week-off crediting and holiday logic](issues/04-audit-compoff-weekoff-holiday-logic.md): Crediting math verified sound — no double crediting, implicit week-off matches the glossary, patterns resolve from one source. But Comp-Off Credit accrual does not exist at all (F1, high — documented entitlement is vaporware), payroll's excess-CL math ignores the balance ledger (F2), and Optional Holiday quota/approval is unimplemented (F3, feature decision).
- [Audit payroll run lifecycle and blockers](issues/05-audit-payroll-run-lifecycle.md): Lifecycle verified sound (snapshot integrity, blocker gates, publish flow, immutability, payslip privacy). Two findings: finalize doesn't verify payslip freshness, so stale attendance can be paid without warning (F1), and overlapping org-wide + team runs can double-pay employees (F2).
- [Audit approval sweep and stage timeout logic](issues/03-audit-approval-sweep-timeouts.md): Sweep machinery verified sound (claim-based idempotency, bounded loop, HR safety net, duration-based timeouts). Two findings: the sweep-side of the decision race — same root cause and fix as ticket 01's F4/F5 (F1) — and manual sweeps polluting cron telemetry (F2, low).
- [Audit attendance marking and self-service windows](issues/02-audit-attendance-marking-flow.md): 5 findings — the 1-tap punch and manager quick-mark overwrite leave-attached days with no guard and strand the request with no exit (F1–F2, high), the two flows disagree with Report's correct supersede pattern (F3), four surfaces compute "today" in device-local time violating the IST convention (F4), and HomeHero is dead code holding the Alumni Vault UI (F5).
- [Audit leave request → chain routing → resolution flow](issues/01-audit-leave-request-chain-flow.md): 9 findings — approved leave never deducts the balance ledger (F1, high), no balance check on submission (F2, high), submission upsert clobbers marked days (F3), reject/approve races can resurrect rejected requests in both the decide path and the sweep (F4–F5), batch approve is all-or-nothing (F6), chain-less requests pend forever (F7), step-in approvals mis-attribute actor role (F8), and TL-only chains auto-approve with no manager review (F9, needs decision).

## Not yet specified

- New decisions may surface during batch implementation (e.g. migration edge cases, interaction between the comp-off and leave-rule engines) — graduate into tickets if they can't be settled inline within a batch.

## Out of scope

<!-- work ruled beyond the destination; closed, never graduates -->

- Performance and bundle work — owned by the performance-audit map.
- Security, RLS, and policy hardening — owned by the production-audit and role-based-access maps.
- Net-new features.
- UX redesign beyond the conventions documented in `CONTEXT.md`.
