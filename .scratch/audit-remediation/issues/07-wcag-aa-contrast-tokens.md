# Ticket 07: Fix WCAG AA Contrast Tokens in DeclarationForm.tsx & departments.ts

**Phase:** Phase 1: Immediate CI & Test Integrity  
**Priority:** High  
**Type:** bug  
**Status:** resolved  
**Estimated Effort:** S  
**Blocked by:** None  
**Audit Finding Reference:** A11Y-01  

---

## Target Files

- [src/features/tax/components/DeclarationForm.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/tax/components/DeclarationForm.tsx)
- [src/lib/departments.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/departments.ts)
- [tests/unit/a11y-focus-and-touch-targets.test.ts](file:///C:/Users/HP/Projects/daily-check-in/tests/unit/a11y-focus-and-touch-targets.test.ts)

---

## Problem Statement & Root Cause

Light-mode tokens `text-amber-700`, `text-amber-600`, and `text-emerald-600` fail WCAG 2.1 AA 1.4.3 minimum contrast (< 4.5:1 on light backgrounds). This causes `tests/unit/a11y-focus-and-touch-targets.test.ts` to fail.

---

## Acceptance Criteria

- [x] In `DeclarationForm.tsx` and `departments.ts`, replace `text-amber-700` and `text-amber-600` with `text-amber-800 dark:text-amber-300`.
- [x] Replace `text-emerald-600` with `text-emerald-800 dark:text-emerald-400`.
- [x] `bun test tests/unit/a11y-focus-and-touch-targets.test.ts` passes.

---

## Implementation Guidance

- Search for `text-amber-700`, `text-amber-600`, and `text-emerald-600` in `DeclarationForm.tsx` and `departments.ts`.
- Replace with WCAG AA compliant dark-mode compatible tokens.
- Run `bun test tests/unit/a11y-focus-and-touch-targets.test.ts`.

---

## Verification Command

```bash
bun test tests/unit/a11y-focus-and-touch-targets.test.ts
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-contrast-rpc
- **Date Completed:** 2026-11-24
- **Key Changes Made:** In `DeclarationForm.tsx`, replaced all remaining instances of `text-emerald-600` and `text-amber-700` with WCAG AA compliant dark-mode compatible tokens (`text-emerald-800 dark:text-emerald-400`, `text-amber-800 dark:text-amber-300`). In `departments.ts`, replaced `text-amber-700` with `text-amber-800 dark:text-amber-300` in `DEPARTMENT_METADATA["Executive & Leadership"]`.
- **Verification Output:**
```
bun test v1.3.8 (b64edcb4)
tests\unit\a11y-focus-and-touch-targets.test.ts:
...
(pass) Accessibility: Touch Targets (44px+) & Keyboard Navigation Order > 7. F80: contrast tokens darkened for WCAG AA > no longer uses the failing amber-700/amber-600/emerald-600 light-mode text tokens [140.00ms]
...
 17 pass
 0 fail
 65 expect() calls
Ran 17 tests across 1 file. [3.15s]
```
