# 0004: Central holiday calendar and payroll integration

We store public holidays in `company_holidays` with mandatory and optional flags, support Excel bulk upload, and auto-credit mandatory holidays as paid days during payroll runs.

## Status

Accepted

## Context

Previously, `PH` (Paid Holiday) was only an attendance code. Employees had to submit `PH` manually for every public holiday. If an employee missed a submission, payroll treated the day as an unapproved absence and deducted Loss of Pay.

## Considered options

1. **Manual employee marking**: Keep requiring employees to log holidays individually. Rejected because missed entries caused payroll errors and manual HR fixes.
2. **Pre-populating attendance rows**: Run a cron job to insert `PH` rows for every employee in advance. Rejected because it clutters `attendance_entries`, drifts when dates change, and complicates mid-period joiners or employees who work on a holiday.
3. **Holiday calendar with implicit payroll credit and Excel upload**: Store holidays in `company_holidays` with `is_optional` and import schedules via `BulkUploadFlow`. Mandatory holidays within `scopedDays` count as payable days unless an explicit attendance entry exists.

## Consequences

- `company_holidays` stores `id`, `date`, `name`, `is_optional`, `year`, and `created_at`.
- Admin UI manages holidays and supports Excel uploads.
- `computePayslip` auto-credits mandatory holidays inside `scopedDays` as `paid_holiday`.
- Optional holidays require an employee request and approval before payroll credits them.
- Migrations `0076` and `0095` (`locations_holiday_calendars`) generalized holidays beyond a single central roster to support location-specific calendars.
