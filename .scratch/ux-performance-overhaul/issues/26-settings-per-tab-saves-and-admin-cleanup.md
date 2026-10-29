# 26 — Settings per-tab saves and admin cleanup

**What to build:** Settings that save exactly what the active tab shows, warn on unsaved changes, confirm
destructive deletes, and remove the navigation and copy contradictions in admin screens.

**Blocked by:** 05 — Navigation shell and hubs.

**Status:** ready-for-agent

**Slice:** Payroll + HR

- [ ] Each settings tab saves only its own data, and the button label names that tab.
- [ ] Switching tabs or navigating away with unsaved changes warns the user; drafts survive tab switches.
- [ ] Holiday, email-template, and team-chain deletions require confirmation.
- [ ] Holidays appears once; the attendance-code page title matches its navigation label.
- [ ] Empty-state calls to action match the actual button labels.
- [ ] The holiday payroll guardrail remains enforced.
- [ ] Tests cover per-tab save, dirty state, delete confirmation, and guardrails.
