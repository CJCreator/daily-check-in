# Ticket 10: Delete 28 Unused Scaffolded UI Components in src/components/ui/

**Phase:** Phase 2: Code Quality & Dead Code Pruning  
**Priority:** High  
**Type:** task  
**Status:** resolved  
**Estimated Effort:** S  
**Blocked by:** 01, 09  
**Audit Finding Reference:** DEAD-01  

---

## Target Files

- [src/components/ui/accordion.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/accordion.tsx)
- [src/components/ui/aspect-ratio.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/aspect-ratio.tsx)
- [src/components/ui/avatar.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/avatar.tsx)
- [src/components/ui/breadcrumb.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/breadcrumb.tsx)
- [src/components/ui/calendar.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/calendar.tsx)
- [src/components/ui/card.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/card.tsx)
- [src/components/ui/carousel.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/carousel.tsx)
- [src/components/ui/chart.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/chart.tsx)
- [src/components/ui/collapsible.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/collapsible.tsx)
- [src/components/ui/context-menu.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/context-menu.tsx)
- [src/components/ui/drawer.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/drawer.tsx)
- [src/components/ui/form.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/form.tsx)
- [src/components/ui/hover-card.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/hover-card.tsx)
- [src/components/ui/input-otp.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/input-otp.tsx)
- [src/components/ui/menubar.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/menubar.tsx)
- [src/components/ui/navigation-menu.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/navigation-menu.tsx)
- [src/components/ui/pagination.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/pagination.tsx)
- [src/components/ui/popover.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/popover.tsx)
- [src/components/ui/radio-group.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/radio-group.tsx)
- [src/components/ui/resizable.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/resizable.tsx)
- [src/components/ui/scroll-area.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/scroll-area.tsx)
- [src/components/ui/separator.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/separator.tsx)
- [src/components/ui/sidebar.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/sidebar.tsx)
- [src/components/ui/skeleton.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/skeleton.tsx)
- [src/components/ui/slider.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/slider.tsx)
- [src/components/ui/toggle-group.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/toggle-group.tsx)
- [src/components/ui/toggle.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/toggle.tsx)
- [src/components/ui/tooltip.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/tooltip.tsx)

---

## Problem Statement & Root Cause

28 scaffolded UI component files in `src/components/ui/` have 0 importers across the application, adding ~2,500 lines of dead code that pull in unused NPM dependencies.

---

## Acceptance Criteria

- [x] Delete all 28 named files from `src/components/ui/`.
- [x] Confirm no build or typecheck breakages occur.
- [x] `bun run typecheck` and `bun run build` pass cleanly.

---

## Implementation Guidance

- Remove each of the 28 unused component files.
- Run `bun run typecheck` to verify no accidental imports.
- Run `bun run build`.

---

## Verification Command

```bash
bun run typecheck && bun run build
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-contrast-rpc
- **Date Completed:** 2026-11-24
- **Key Changes Made:** Deleted all 28 unused scaffolded UI components in `src/components/ui/` (accordion.tsx, aspect-ratio.tsx, avatar.tsx, breadcrumb.tsx, calendar.tsx, card.tsx, carousel.tsx, chart.tsx, collapsible.tsx, context-menu.tsx, drawer.tsx, form.tsx, hover-card.tsx, input-otp.tsx, menubar.tsx, navigation-menu.tsx, pagination.tsx, popover.tsx, radio-group.tsx, resizable.tsx, scroll-area.tsx, separator.tsx, sidebar.tsx, skeleton.tsx, slider.tsx, toggle-group.tsx, toggle.tsx, tooltip.tsx).
- **Verification Output:**
```
$ tsc --noEmit
$ vite build
✓ 2714 modules transformed.
✓ built in 16.31s (client)
✓ built in 14.58s (ssr)
✓ built in 8.95s (nitro)
```
