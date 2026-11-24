# Ticket 14: Increase Header Touch Targets to 44px in AppShell.tsx & Fix Test Assertion

**Phase:** Phase 2: Code Quality & Dead Code Pruning  
**Priority:** High  
**Type:** bug  
**Status:** resolved  
**Estimated Effort:** S  
**Blocked by:** 01  
**Audit Finding Reference:** A11Y-02  

---

## Target Files

- [src/components/AppShell.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/AppShell.tsx)
- [tests/unit/a11y-focus-and-touch-targets.test.ts](file:///C:/Users/HP/Projects/daily-check-in/tests/unit/a11y-focus-and-touch-targets.test.ts)

---

## Problem Statement & Root Cause

Mobile navigation toggle (40px), sign-out button (40px), and command palette trigger (36px) violate WCAG 2.5.5 minimum touch target size (44x44px). Unit test checked global HTML string and missed the violation.

---

## Acceptance Criteria

- [x] In `AppShell.tsx`, update mobile nav toggle and sign-out buttons to `h-11 w-11 min-h-[44px] min-w-[44px]`.
- [x] Update command palette trigger to `min-h-[44px]`.
- [x] Fix unit test assertion to check scoped button elements rather than full HTML string.
- [x] `bun test tests/unit/a11y-focus-and-touch-targets.test.ts` passes.

---

## Implementation Guidance

- Update button dimensions in `src/components/AppShell.tsx` lines 331, 433, and 478.
- Refactor test in `tests/unit/a11y-focus-and-touch-targets.test.ts` lines 89-118.
- Run the unit test.

---

## Verification Command

```bash
bun test tests/unit/a11y-focus-and-touch-targets.test.ts
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-types (Session 3544bb3b-8163-40d1-82e3-e384ac2d109e)
- **Date Completed:** 2026-11-24
- **Key Changes Made:**
  - `src/components/AppShell.tsx`: Increased dimensions of mobile nav toggle button and sign-out button to `h-11 w-11 min-h-[44px] min-w-[44px]`. Increased minimum height of command palette trigger to `min-h-[44px]`.
  - `tests/unit/a11y-focus-and-touch-targets.test.ts`: Scoped touch target assertions to individual matched button element strings (`Toggle navigation menu`, `Sign out`, `Open command palette`, `Toggle color theme`, and `aria-haspopup="dialog"`) rather than testing against the whole page HTML.
- **Verification Output:**
  - `bun test tests/unit/a11y-focus-and-touch-targets.test.ts`: 18 tests passed, 0 failed.
