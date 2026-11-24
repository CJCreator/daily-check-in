# Ticket 12: Sanitize PostgREST Error Exposure (REM-035 / SRV-33) across Server Functions

**Phase:** Phase 2: Code Quality & Dead Code Pruning  
**Priority:** High  
**Type:** security  
**Status:** resolved  
**Estimated Effort:** M  
**Blocked by:** 01  
**Audit Finding Reference:** SEC-01, CODE-01  

---

## Target Files

- [eslint.config.js](file:///C:/Users/HP/Projects/daily-check-in/eslint.config.js)
- [src/lib/approvals.functions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/approvals.functions.ts)
- [src/lib/access.functions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/access.functions.ts)
- [src/lib/payroll.server.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/payroll.server.ts)
- [src/lib/employee.functions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/employee.functions.ts)
- [src/lib/leave-balance.server.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/leave-balance.server.ts)
- [src/lib/assets.functions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/assets.functions.ts)
- [src/lib/fnf.functions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/fnf.functions.ts)

---

## Problem Statement & Root Cause

Over 100 call sites across server functions throw raw error messages (`throw new Error(error.message)` or `throw delErr`), leaking PostgreSQL table names, constraint names, and column data to client toasts and network responses.

---

## Acceptance Criteria

- [x] Replace all bare `throw new Error(error.message)` and `throw error` calls in `src/lib/` with `throw dbError(error, '<User-safe message>')` from `@/lib/server-utils.server`.
- [x] Upgrade ESLint rule `REM-035` (`no-restricted-syntax`) in `eslint.config.js:105` from `'warn'` to `'error'`.
- [x] `bun run lint` passes with 0 warnings on rule `REM-035`.

---

## Implementation Guidance

- Sweep `src/lib/*.functions.ts` and `src/lib/*.server.ts` for raw error throws.
- Import `dbError` from `@/lib/server-utils.server` and sanitize each throw.
- Update `eslint.config.js` to change rule severity to `'error'`.
- Run `bun run lint`.

---

## Verification Command

```bash
bun run lint
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** error-sec
- **Date Completed:** 2026-11-24
- **Key Changes Made:** 
  - Swept all 54 files in `src/lib/` and replaced 256 occurrences of bare `throw new Error(error.message)` / `throw new Error(err.message)` / `throw error` / `throw err` with `throw dbError(err, "<User-safe message>")`.
  - Added imports for `dbError` across all affected files (`@/lib/server-utils.server` for `*.server.ts`, `@/lib/user-message` for `*.functions.ts` and client/shared files per rule REM-051).
  - Handled domain punch bounds check safely without leaking raw object properties.
  - Upgraded ESLint rule `REM-035` (`no-restricted-syntax`) in `eslint.config.js` from `'warn'` to `'error'`.
  - Formatted all updated files with Prettier.
- **Verification Output:** 
  - `bun run lint` passed with 0 errors and 0 warnings.
  - `bun run typecheck` passed with 0 errors. 
