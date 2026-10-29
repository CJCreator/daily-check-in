# 28 — Final integration and rollout

**What to build:** The verified, documented production rollout of the complete overhaul, with all budgets
measured and every slice demonstrated end to end on staging.

**Blocked by:** 04 — CI budget harness; 06 — App shell responsiveness; 07 — Asset and cache quick wins;
09 — Auth validation measurement and conditional migration; 12 — Attendance page; 14 — Command palette and
scoped search; 17 — Approvals query and render performance; 18 — Notification deep links and visible polling;
20 — Report write path and undo; 22 — Payroll performance; 23 — Onboarding compensation fields;
25 — Offboarding flow; 26 — Settings per-tab saves and admin cleanup; 27 — Work-hours dashboard performance.

**Status:** ready-for-agent

**Slice:** Final gate

- [ ] All six workflows pass end to end on staging with the real backend.
- [ ] Click, latency, bundle, and accessibility budgets pass or have signed exceptions.
- [ ] Production RUM records a post-deploy baseline for every core route.
- [ ] A production smoke test passes after deploy.
- [ ] The ADR, spec, runbooks, and ticket statuses reflect the shipped state.
- [ ] A rollback position and restore runbook are documented.
- [ ] No P1 or P2 regression is open; the owner signs off.
