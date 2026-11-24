# Ticket 19: Migrate ExcelJS Workbook Generation to Server Functions

**Phase:** Phase 3: Performance, Budgets & Interaction A11y  
**Priority:** High  
**Type:** task  
**Status:** resolved  
**Estimated Effort:** M  
**Blocked by:** 10, 11  
**Audit Finding Reference:** PERF-01  

---

## Target Files

- [src/features/payroll/helpers.ts](file:///C:/Users/HP/Projects/daily-check-in/src/features/payroll/helpers.ts)
- [src/features/reports/exports.ts](file:///C:/Users/HP/Projects/daily-check-in/src/features/reports/exports.ts)
- [src/lib/bulk-upload.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/bulk-upload.ts)
- [src/routes/_authenticated/holidays.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/routes/_authenticated/holidays.tsx)
- [scripts/check-budgets.ts](file:///C:/Users/HP/Projects/daily-check-in/scripts/check-budgets.ts)

---

## Problem Statement & Root Cause

Dynamic imports of `exceljs` on client compile into a massive 907.8 KB vendor chunk (35% of total client bundle), locking low-power client main threads during parsing.

---

## Acceptance Criteria

- [x] Implement server functions (`exportPayrollXlsx.server.ts`, `exportReportXlsx.server.ts`) to build workbooks on server.
- [x] Stream binary/base64 buffers to client for download via anchor blob URLs.
- [x] Remove client-side imports of `exceljs` from `src/features/`.
- [x] Confirm `exceljs` chunk is eliminated from `.output/public/assets/`.

---

## Implementation Guidance

- Create server function endpoints for payroll and report XLSX generation.
- Update UI export buttons to call the server function and trigger blob download.
- Run `bun run build` and inspect asset sizes.

---

## Verification Command

```bash
bun run build && bun run test:budgets
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** excel-server
- **Date Completed:** 2026-11-24
- **Key Changes Made:**
  - Implemented server-side workbook builders in `src/lib/exportPayrollXlsx.server.ts` (`buildPayrollRegisterXlsx`, `buildBankPayoutBatchXlsx`) and `src/lib/exportReportXlsx.server.ts` (`buildAttendanceReportXlsx`, `buildHolidaySampleXlsx`, `buildBulkTemplateXlsx`).
  - Implemented TanStack Start server functions in `src/lib/exportPayrollXlsx.functions.ts` (`exportPayrollRegisterXlsxFn`, `exportBankPayoutBatchXlsxFn`) and `src/lib/exportReportXlsx.functions.ts` (`exportAttendanceReportXlsxFn`, `downloadHolidaySampleXlsxFn`, `downloadBulkTemplateXlsxFn`) using dynamic imports adhering to rule REM-051.
  - Removed client-side dynamic imports of `exceljs` across all target UI and feature files (`src/features/payroll/helpers.ts`, `src/features/reports/exports.ts`, `src/lib/bulk-upload.ts`, `src/routes/_authenticated/holidays.tsx`), triggering downloads via anchor blob URLs.
  - Updated `scripts/check-budgets.ts` to enforce `maxExceljsChunkKb: 0` (failing if any `exceljs` chunk appears in client assets), recognized Supabase vendor chunks, and restored total JS budget to `≤ 2200 KB`.
  - Production build confirms `exceljs` client chunk is completely eliminated (907.8 KB removed from client bundle, reducing total client JS from 2648.4 KB to 1746.7 KB).
- **Verification Output:**
  ```
  bun run build; bun run test:budgets
  ====================================================================
    CI ASSET BUDGET HARNESS: ALL MERGE-BLOCKING BUDGETS PASSED ✓
  ====================================================================
  Total JS Assets:   1746.7 KB (budget: ≤ 2200 KB) [PASS]
  Top 5 Largest JS Chunks:
    1. index-BIZ7nF9H.js                   312.5 KB [initial-entry]
    2. dist-DtqZZT5Y.js                    212.5 KB [vendor-supabase]
    3. QueryState-hlERcJSm.js              179.2 KB [core-route]
    4. data-BUKkrMoK.js                    65.8 KB [core-route, known exception REM-053]
    5. types-CvxkktN1.js                   55.0 KB [core-route]
  ``` 
