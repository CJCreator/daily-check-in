# Audit onboarding, navigation and persona flow consistency

Type: research
Status: resolved
Blocked by: none

## Question

Do people flows and navigation behave coherently? Trace: onboarding invitation → set-password → Pending First Login → first mark; nav visibility per role (`nav.ts`) vs actual route reachability (`canReachPath`); Multi-Role hierarchy (highest role wins) and Persona Switcher not changing permissions; empty states for unassigned managers/hasExplicitZeroScope guards; consolidated People/Payroll/Policies/Settings hubs; notifications (in-app, Broadcast, Channel) firing on the right events; Display Alias applied consistently.

## Answer

### F1 — MEDIUM: Display Alias is stored but never consumed

The Settings screen collects `display_aliases` for `team_lead`/`manager`/`hr_admin`/`team` (`settings_.organization.tsx:713-770`) and the profile functions persist it (`company.functions.ts`), but **no rendering code reads it** — verified by search: zero consumers outside the settings editor. The glossary defines Display Alias as user-facing vocabulary replacement ("Supervisor" for Team Lead, "People Ops" for HR Admin, "Department" for Team), and CONTEXT.md's Microcopy section establishes role badges (`[Team Lead]`, `[Manager]`, `[HR / Admin]`) — all hardcoded. Config theater, same shape as ticket 07 F1.

### F2 — MEDIUM: The documented Persona Switcher doesn't exist

CONTEXT.md documents "an ergonomic viewport toggle allowing multi-role users to alternate between personal self-service and management cockpits without altering underlying session permissions". No such toggle exists anywhere (search: zero matches for persona/switcher). `home.tsx` composes by `primaryRole` only, `AppShell` shows the union nav. This is the inverse case of F1: a documented feature entirely absent rather than stored-but-unread. (Ticket 09 may rule this out of scope as a missing feature, or treat it as a documented-convention violation — user's call.)

### F3 — LOW: `canReachPath` misses `skipLevelOverride` in the basePaths/union check order

No actual hole found (checked all 19 NavPath routes: base paths, approver paths, HR paths — nav-union ⊆ canReachPath holds via role checks), but `canReachPath` re-encodes role→route knowledge in a parallel structure to `NAV_BY_ROLE` — two sources of truth for "what can this role reach" that must be updated in tandem. A nav item added without a matching `canReachPath` branch silently 404s via redirect to /home with no explanation. Structural fragility, not a live defect.

### F4 — INFO: EmployeeProfileDialog "Pending first login" chip lacks an action link

The chip renders (`EmployeeProfileDialog.tsx:83`, `onboard.tsx:276`) but offers no "Resend invitation" affordance — a stuck-looking state (the email may never have arrived) with no recovery path in the same view. Flow friction, not a defect.

### Verified sound

- **First-login flow**: invite → set-password (complexity-validated) → `mark_first_login` RPC (called in both `set-password.tsx:60` and `data.ts:85` — idempotent, dual call harmless) → `Pending first login` chip clears → redirect to `/mark`. No stuck states.
- **Union nav**: `getNavForRole` accumulates unique items across roles; alumni allowlist short-circuits to 3 items; `skipLevelOverride` grants `/approvals` exactly when `canReachPath` does — RBAC map's guards hold.
- **Empty states**: `TodayStatus` explicit zero-scope banner; `CockpitHome` unassigned-coverage banner preserved per the "Resilient Edge Case Handling" convention.
- **Notifications**: insert-only inbox (`notify.server.ts`), route map (`notifications.ts:26`) includes `account_first_login → /employees`, no orphaned events found.
- **Hubs**: People/Payroll/Policies/Settings consolidation matches the documented 4-hub administrative layout.
