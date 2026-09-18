# Dynamic-import xlsx in holidays.tsx and bulk-upload.ts

Type: task
Status: closed
Blocked by: none
Severity: medium

## Problem

`src/routes/_authenticated/holidays.tsx:7` and `src/lib/bulk-upload.ts:7` both do `import * as XLSX from "xlsx"` at module top level. This is inconsistent with `src/routes/_authenticated/report.tsx:421` and `payroll-runs.tsx:333`, which correctly load it lazily via `const XLSX = await import("xlsx")` only inside the export/upload handler, at the point of use.

`xlsx` is one of the largest dependencies in the tree. Until ticket 01 lands, this eager import is part of the single monolithic bundle everyone downloads; even after ticket 01 lands, it still means the holidays route's own chunk carries the full xlsx library even for users who never touch the bulk-upload/template-download feature.

## Task

Convert both eager imports to dynamic imports at the point of use, matching the existing pattern in `report.tsx` and `payroll-runs.tsx`:

```ts
// instead of: import * as XLSX from "xlsx";
const XLSX = await import("xlsx");
```

Update all call sites in `holidays.tsx` and `bulk-upload.ts` that reference `XLSX.*` to only do so inside the async handler where the dynamic import happens (or destructure right after the `await import`).

## Acceptance Criteria

- [x] Neither `holidays.tsx` nor `bulk-upload.ts` has a top-level static import of `xlsx`.
- [x] `xlsx`-dependent functionality (holiday template download/upload, bulk upload) still works end-to-end — manually verify or run the relevant Playwright e2e test if one covers it.
- [x] Build output confirms `xlsx` is no longer part of the initial/eagerly-loaded chunk for the holidays route (check the chunk that loads on navigating to `/holidays` without triggering an export — it should not include xlsx until the export action runs).
- [x] `bun run test:all` passes.

## Resolution

Replaced all static `import * as XLSX from "xlsx"` imports in both `src/routes/_authenticated/holidays.tsx` and `src/lib/bulk-upload.ts` with on-demand `const XLSX = await import("xlsx")` calls inside the corresponding async action handlers (`handleFileUpload`, `downloadSample`, `downloadTemplate`, and `parseWorkbook`). In the production client build, the 424 kB `xlsx-BivLitlN.js` chunk is now strictly isolated as an async dynamic chunk and is not bundled with the `holidays` route (which now weighs only 10.2 kB).
