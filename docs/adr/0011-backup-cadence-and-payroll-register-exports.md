# 0011: Backup cadence and payroll register exports

We provide Excel exports for the Monthly Attendance Report and Payroll Register, paired with CLI backup, restore, and disaster-recovery drill scripts outside managed PostgreSQL.

## Status

Accepted

## Context

Previously, the app had no Excel export paths for monthly attendance matrices or calculated payroll runs. Database corruption or lost provider access would leave HR without portable records for accounting, tax audits, or recovery.

## Considered options

1. **Managed database snapshots only**: Rely solely on cloud point-in-time recovery. Rejected because snapshots are not portable spreadsheets and fail if account access is disrupted.
2. **Continuous external database replication**: Stream logical backups continuously to external object storage. Rejected as excessive for the operational scale.
3. **UI Excel exports and CLI recovery scripts**: Let HR download Excel registers from the app after finalizing payroll, and run CLI scripts for structured backups, restores, and drills.

## Consequences

- [src/routes/_authenticated/report.tsx](../../src/routes/_authenticated/report.tsx) provides an **Export to Excel** action for the monthly attendance grid and employee totals.
- [src/routes/_authenticated/payroll-runs.tsx](../../src/routes/_authenticated/payroll-runs.tsx) provides an **Export Payroll Register** action outputting an `.xlsx` file with attendance, gross pay, statutory deductions, net pay, PAN, UAN, and ESI.
- `scripts/backup-db.ts` exports structured JSON and CSV snapshots of core tables on a monthly cadence.
- `scripts/restore-db.ts` restores database backups, and `scripts/dr-drill.ts` exercises disaster-recovery verification.
