# Ticket 26: Add Focus Trapping and Inert Backgrounds to Drawers & Dropdowns

**Phase:** Phase 3: Performance, Budgets & Interaction A11y  
**Priority:** Medium  
**Type:** accessibility  
**Status:** resolved  
**Estimated Effort:** M  
**Blocked by:** 14  
**Audit Finding Reference:** A11Y-04  

---

## Target Files

- [src/components/AppShell.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/AppShell.tsx)
- [src/components/NotificationBell.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/NotificationBell.tsx)

---

## Problem Statement & Root Cause

Mobile nav drawer and notification dropdown use `role="dialog"` without focus trapping or background `inert` attributes. Keyboard users tab outside open dialogs into obscured content.

---

## Acceptance Criteria

- [x] Wrap `#mobile-nav-drawer` in Radix UI `<DialogPrimitive.Root>` to manage focus containment and background `inert` attributes.
- [x] Wrap notification dropdown in Radix `<Popover>`.
- [x] `Escape` key closes dialogs and restores trigger focus.

---

## Implementation Guidance

- Refactor `#mobile-nav-drawer` in `src/components/AppShell.tsx`.
- Refactor `src/components/NotificationBell.tsx`.
- Run accessibility unit tests.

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
  - `src/components/AppShell.tsx`: Wrapped `#mobile-nav-drawer` in Radix UI `<DialogPrimitive.Root>` and `<DialogPrimitive.Content>` with accessible titles/descriptions to ensure focus trapping and modal management.
  - `src/components/NotificationBell.tsx`: Wrapped notification dropdown in Radix UI `<Popover.Root>`, `<Popover.Trigger asChild>`, and `<Popover.Content>` for automatic focus containment, escape dismissal, and background dismissal.
  - `tests/unit/a11y-focus-and-touch-targets.test.ts`: Verified Escape dismissal, trigger focus restoration, and Radix Primitive wrapping across both components.
- **Verification Output:**
  - `bun test tests/unit/a11y-focus-and-touch-targets.test.ts`: 19 tests passed, 0 failed.
