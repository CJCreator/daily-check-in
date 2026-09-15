# 0003: Clean Month Cutover Strategy

To ensure zero payroll data corruption and eliminate the risks of importing legacy spreadsheets, we decided to adopt a hard cutover on the 1st of a calendar month without importing historical attendance records into the database, leaving pre-cutover payroll records archived externally.

## Status

Accepted

## Context

Before transitioning to the application, employee attendance and payroll were maintained in spreadsheets. A migration of legacy punch data would require mapping legacy status codes, retroactively creating approval chains, reconciling partial historical records, and building custom parsers for legacy formats. Because payroll runs in the system operate on self-contained monthly calendar periods, historical records prior to the cutover month are not needed to compute accurate monthly payable days.

## Considered Options

1. **One-Time Bulk Attendance Importer**: Build custom importers to ingest historical punch data from spreadsheets. Rejected due to high risk of data inconsistency, schema divergence, and unneeded complexity.
2. **Cumulative YTD opening balance migration**: Track year-to-date gross and tax withheld in the application. Rejected because annual tax reconciliation and Form 16 issuance remain handled by external accounting workflows.
3. **Hard cutover on month boundary**: Start fresh on the 1st of a calendar month with live daily tracking; archive spreadsheet records externally.

## Consequences

- No attendance entries exist in the database for dates prior to the cutover month.
- First payroll run in the application will be for the cutover month.
- Prior years' and prior months' payroll history remains referenced in legacy spreadsheet archives.
