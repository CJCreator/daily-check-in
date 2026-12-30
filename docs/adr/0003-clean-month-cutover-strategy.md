# 0003: Clean month cutover strategy

We start live attendance and payroll on the 1st of a calendar month without importing historical attendance rows. Pre-cutover spreadsheet records stay archived outside the database.

## Status

Accepted

## Context

Before this application, attendance and payroll lived in spreadsheets. Importing legacy punch rows would require mapping legacy status codes, recreating approval chains, reconciling partial records, and writing custom parsers. Because payroll runs cover self-contained monthly calendar periods, historical attendance before the cutover month is not required to compute payable days.

## Considered options

1. **One-time bulk attendance importer**: Write custom importers for legacy spreadsheet punches. Rejected due to data inconsistency, schema divergence, and unnecessary complexity.
2. **Cumulative YTD opening balance migration**: Import year-to-date gross and tax withheld into the database at cutover. Rejected at launch to keep initial cutover scoped to monthly attendance and payroll.
3. **Hard cutover on a month boundary**: Start fresh on the 1st of a calendar month and archive legacy spreadsheets externally.

## Consequences

- The database holds no attendance entries before the cutover month.
- The first payroll run covers the cutover month.
- Historical payroll records prior to cutover stay in external spreadsheet archives.
- Form 16 generation was later added in-app under ADR 0026 (`src/lib/form16.ts`, `src/lib/form16.server.ts`, migration `0050`).
- Opening leave balance import is supported in-app through `balances-import.tsx`.
