# 0004: Central Holiday Calendar and Payroll Integration

To eliminate the operational risk of employees forgetting to log paid public holidays and being penalized with Loss of Pay, we decided to introduce a central `company_holidays` roster supporting both mandatory and optional (floating) holidays with Excel bulk-upload capability, and auto-credit mandatory holidays as paid days during payroll runs.

## Status

Accepted

## Context

Previously, `PH` (Paid Holiday) was only an attendance short code. Every employee had to manually submit a `PH` attendance entry for every public holiday. If an employee omitted this entry, the payroll calculation interpreted the day as an unapproved absence, penalizing the employee with Loss of Pay.

## Considered Options

1. **Manual employee marking (Status Quo)**: Continue requiring employees to mark holidays individually. Rejected due to recurring payroll errors, high HR friction, and unfair pay deductions.
2. **Bulk pre-populating attendance rows**: Run a cron job to insert `PH` entries for all employees in advance. Rejected because it pollutes `attendance_entries`, creates sync issues when dates change, and complicates edge cases like mid-period joiners and employees who actually worked on the holiday.
3. **Central holiday calendar with implicit payroll integration and Excel upload**: Store holidays in a dedicated `company_holidays` table with an `is_optional` flag and support Excel import via `BulkUploadFlow`. Mandatory holidays falling within an employee's `scopedDays` automatically count towards payable days in payroll unless an explicit attendance entry (e.g. worked for comp-off) is present.

## Consequences

- New `company_holidays` table with `id`, `date`, `name`, `is_optional`, `year`, `created_at`.
- Admin UI for managing holidays and uploading holiday schedules via Excel.
- `computePayslip` checks `company_holidays` for mandatory holidays within `scopedDays` and auto-credits them as `paid_holiday`.
- Optional holidays require employee application and approval before being credited.
