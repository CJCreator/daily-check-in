# Ticket 22: Eliminate Static *.server Module Imports in *.functions.ts (REM-051)

**Phase:** Phase 3: Performance, Budgets & Interaction A11y  
**Priority:** High  
**Type:** architecture  
**Status:** resolved  
**Estimated Effort:** M  
**Blocked by:** 12  
**Audit Finding Reference:** ARCH-01  

---

## Target Files

- [eslint.config.js](file:///C:/Users/HP/Projects/daily-check-in/eslint.config.js)
- [src/lib/access.functions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/access.functions.ts)
- [src/lib/approvals.functions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/approvals.functions.ts)
- [src/lib/bulk-upload.functions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/bulk-upload.functions.ts)
- [src/lib/fnf.functions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/fnf.functions.ts)

---

## Problem Statement & Root Cause

9 static imports of `*.server` modules in `*.functions.ts` violate `REM-051`, leaking Node.js streams and PDF libraries into client bundles.

---

## Acceptance Criteria

- [x] Convert static `*.server` imports to dynamic `await import(...)` inside handler bodies.
- [x] Move validator schemas to client-safe shared files (`*.ts`).
- [x] Elevate ESLint rule `REM-051` in `eslint.config.js:79` to `'error'`.
- [x] `bun run lint` passes.

---

## Implementation Guidance

- Refactor the 9 static import locations across the 4 server function files.
- Update `eslint.config.js` severity.
- Run `bun run lint`.

---

## Verification Command

```bash
bun run lint
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-lint
- **Date Completed:** 2026-11-24
- **Key Changes Made:** 
  - Converted static `*.server` imports to dynamic `await import(...)` inside handler bodies across `src/lib/access.functions.ts`, `src/lib/approvals.functions.ts`, `src/lib/bulk-upload.functions.ts`, and `src/lib/fnf.functions.ts`.
  - Moved `readUploadRequest` validator and upload limits to client-safe shared file `src/lib/bulk-upload.ts`.
  - Extracted shared PDF types (`PdfLine`) to client-safe `src/lib/pdf.ts`.
  - Elevated ESLint rule `REM-051` in `eslint.config.js` to `'error'`.
- **Verification Output:** `bun run lint` passed with exit code 0 (0 errors, 256 warnings).
