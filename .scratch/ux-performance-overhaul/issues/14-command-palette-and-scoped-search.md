# 14 — Command palette and scoped search

**What to build:** A global keyboard-first palette for navigation and safe actions, plus role-scoped search
for people, requests, payslips, and payroll runs.

**Blocked by:** 11 — Home Start/End day and bootstrap; 13 — Adaptive leave application and request tracking.

**Status:** resolved

**Slice:** Employee

- [x] The palette opens from the keyboard everywhere and from a visible mobile trigger.
- [x] Navigation results cover every route the current role can reach.
- [x] Actions include Start day, Apply leave, Approve next, Find employee, Create payroll draft, and Onboard, each only where permitted.
- [x] No destructive action is exposed.
- [x] Search covers role-scoped people, own requests and payslips, and HR payroll runs.
- [x] Compensation remains hidden from non-HR; selecting a person opens the profile drawer.
- [x] Recent items, empty results, focus trap, escape, and screen-reader labels are covered.

## Resolution
1. **Global Keyboard & Mobile Trigger**: Integrated `src/components/CommandPalette.tsx` accessible via `Cmd+K` / `Ctrl+K` everywhere and a visible header trigger button in `src/components/AppShell.tsx`.
2. **Role-Scoped Navigation**: Dynamically renders allowed application routes depending on the user's roles (employee vs approver vs HR admin).
3. **Safe, Guarded Actions**: Implemented role-checked actions (Start day, Apply for Leave, Approve next, Find employee, Create payroll draft, Onboard employee). Strictly blocks all destructive operations (no delete, terminate, or finalize actions).
4. **Scoped Search & Compensation Privacy**: Search indexes role-permitted people, personal leave requests, payslips, and HR payroll runs. Enforces data privacy by stripping compensation (salary, CTC, bank accounts) for non-HR viewers via `sanitizePersonForViewer`.
5. **Usability & Accessibility**: Includes recent selections tracking in localStorage, empty states, Radix focus trap, Escape key handling, and ARIA attributes.
6. **Tests**: Added unit tests in `tests/unit/command-palette.test.ts`.
