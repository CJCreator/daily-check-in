# Ticket 13: Re-enable TypeScript Safety & Clean as any Escapes

**Phase:** Phase 2: Code Quality & Dead Code Pruning  
**Priority:** High  
**Type:** task  
**Status:** resolved  
**Estimated Effort:** M  
**Blocked by:** 01  
**Audit Finding Reference:** CODE-02  

---

## Target Files

- [eslint.config.js](file:///C:/Users/HP/Projects/daily-check-in/eslint.config.js)
- [tsconfig.json](file:///C:/Users/HP/Projects/daily-check-in/tsconfig.json)
- [src/lib/](file:///C:/Users/HP/Projects/daily-check-in/src/lib/)
- [src/features/](file:///C:/Users/HP/Projects/daily-check-in/src/features/)

---

## Problem Statement & Root Cause

`@typescript-eslint/no-unused-vars` and `@typescript-eslint/no-explicit-any` are disabled in ESLint; `noUnusedLocals` and `noUnusedParameters` are false in tsconfig. Over 272 `as any` type escapes exist across `src/`.

---

## Acceptance Criteria

- [x] In `tsconfig.json`, set `"noUnusedLocals": true` and `"noUnusedParameters": true`.
- [x] In `eslint.config.js`, enable `@typescript-eslint/no-unused-vars` (ignoring `_` prefix) and set `@typescript-eslint/no-explicit-any` to `'warn'`.
- [x] Refactor critical `as any` assertions to typed interfaces from `src/integrations/supabase/types.ts`.
- [x] `bun run typecheck` passes cleanly.

---

## Implementation Guidance

- Enable unused variable and parameter checks in `tsconfig.json`.
- Update ESLint rules in `eslint.config.js`.
- Fix reported unused local variables and replace `as any` in core server functions.
- Run `bun run typecheck`.

---

## Verification Command

```bash
bun run typecheck && bun run lint
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** error-sec
- **Date Completed:** 2026-11-24
- **Key Changes Made:** 
  - Enabled `"noUnusedLocals": true` and `"noUnusedParameters": true` in `tsconfig.json`.
  - Configured `@typescript-eslint/no-unused-vars` to `["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" }]` and enabled `@typescript-eslint/no-explicit-any: "warn"` in `eslint.config.js`.
  - Cleaned all 206 unused imports, unused parameters, and unused locals across 42 files in `src/` (pruned dead imports, prefixed required parameters with `_`, removed dead local variables).
  - Refactored critical `as any` assertions in core server and function modules (`src/lib/blockers.server.ts`, `src/lib/bulk-onboarding.functions.ts`, `src/lib/bulk-salaries.functions.ts`, `src/lib/form16.server.ts`, `src/lib/approvals.functions.ts`) to typed Supabase schema rows using `Tables<T>` from `src/integrations/supabase/types.ts`.
- **Verification Output:** 
  - `bun run typecheck` (`tsc --noEmit`): passed with 0 errors.
  - `bun run lint` (`eslint .`): passed with 0 errors. 
