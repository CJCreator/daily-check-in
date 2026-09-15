# 0011: Backup Cadence and Payroll Register Exports

To guarantee offline record-keeping for accounting/auditing and ensure disaster-recovery independence outside the managed PostgreSQL instance, we decided to implement one-click Excel exports for the Monthly Attendance Report and Payroll Register, accompanied by a server CLI backup script for scheduled table snapshots aligned with monthly payroll finalization.

## Status

Accepted

## Context

The application previously had no data export paths for attendance matrices or calculated payroll runs, despite containing salary and banking figures. If the database became corrupted or provider access was disrupted, historical payroll and attendance data could not be reconstructed. Furthermore, HR lacked a mechanism to export the monthly payroll breakdown to Excel for accountants and tax auditors.

## Considered Options

1. **Managed Database automated snapshots only**: Rely exclusively on cloud provider point-in-time recovery. Rejected because it provides no portable, human-readable records and fails if administrative account access is compromised.
2. **Automated hourly/daily external database streaming**: Continuous logical replication or dumps to an external cloud bucket. Rejected as overengineered for a prototype/pilot stage.
3. **Dual Approach: Monthly UI Register Export + CLI Disaster Recovery Script**: Enable HR to download comprehensive Excel reports directly from the UI upon finalizing payroll, paired with a command-line script (`scripts/backup-db.ts`) for complete structured data dumps.

## Consequences

- [`src/routes/_authenticated/report.tsx`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/routes/_authenticated/report.tsx) gains an "Export to Excel" action that outputs the monthly attendance grid with employee totals.
- [`src/routes/_authenticated/payroll-runs.tsx`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/routes/_authenticated/payroll-runs.tsx) gains an "Export Payroll Register" button generating an `.xlsx` file containing all employee payslip line items (attendance, gross, statutory deductions, net pay, PAN, UAN, ESI).
- A script `scripts/backup-db.ts` allows extracting structured JSON/CSV snapshots of all core tables on a monthly cadence.
