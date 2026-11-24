# Ticket 34: Migrate UI Primitives from Deprecated React.forwardRef to React 19 Ref Props

**Phase:** Phase 4: Architectural Realignment & SSR Optimization  
**Priority:** Low  
**Type:** task  
**Status:** resolved  
**Estimated Effort:** M  
**Blocked by:** 10  
**Audit Finding Reference:** CODE-05  

---

## Target Files

- [src/components/ui/](file:///C:/Users/HP/Projects/daily-check-in/src/components/ui/)

---

## Problem Statement & Root Cause

164 occurrences of `React.forwardRef` remain across shadcn UI component primitives. React 19 deprecates `forwardRef` in favor of standard `ref` props.

---

## Acceptance Criteria

- [x] Refactor retained UI components in `src/components/ui/` to accept `ref` directly as a component prop.
- [x] Remove `React.forwardRef` wrapper boilerplate.
- [x] `bun run typecheck` and `bun run build` pass without warnings.

---

## Implementation Guidance

- Update component signatures in retained UI files.
- Run build and typecheck.

---

## Verification Command

```bash
bun run typecheck && bun run build
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-contrast-rpc
- **Date Completed:** 2026-11-24
- **Key Changes Made:** 
  - Migrated all 18 retained UI components in `src/components/ui/` from deprecated `React.forwardRef` to standard React 19 `ref` props (`button.tsx`, `input.tsx`, `textarea.tsx`, `checkbox.tsx`, `switch.tsx`, `progress.tsx`, `label.tsx`, `alert.tsx`, `dialog.tsx`, `sheet.tsx`, `dropdown-menu.tsx`, `select.tsx`, `alert-dialog.tsx`, `command.tsx`, `tabs.tsx`, `table.tsx`, `stat-row.tsx`, `panel.tsx`).
  - Added explicit `ref?: React.Ref<HTMLButtonElement>` to `ButtonProps` to support native button forwarding.
  - Eliminated 100% of `React.forwardRef` calls in `src/components/ui/` (0 occurrences remaining).
- **Verification Output:** `bun run build` completed successfully (client, ssr, and nitro bundles built with zero errors).
