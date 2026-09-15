# 0009: Operational Timezone and Future-Marking Guardrails

To prevent UTC midnight date skew and protect attendance data integrity, we decided to standardize all system calendar day boundaries, "today" cutoffs, and scheduled routines on a single operational timezone (`Asia/Kolkata` / IST, UTC+5:30), and enforce at the backend API layer that non-leave presence statuses cannot be logged for future dates.

## Status

Accepted

## Context

Previously, client components determined "today" using the user's browser clock, whereas server functions evaluated "today" using UTC (`toISOString().slice(0, 10)`). Between 00:00 and 05:30 IST, the server was 5.5 hours behind, causing early morning payroll calculations to truncate payable days a day early. Additionally, restriction against marking future presence was enforced solely via UI button disabling without backend validation.

## Considered Options

1. **UTC Server Timezone (Status Quo)**: Continue relying on raw UTC. Rejected due to recurring midnight-to-morning date inconsistencies and payroll calculation discrepancies for an Indian organization.
2. **Per-employee configurable timezone**: Store timezone on individual employee records. Rejected as unnecessary overhead since all operations, statutory deductions, and business facilities are anchored in India.
3. **Single Operational Timezone (`Asia/Kolkata`)**: Normalize server date parsing and client time helpers to `Asia/Kolkata`.

## Consequences

- Server utilities format and parse date boundaries using `Intl.DateTimeFormat` or `date-fns-tz` configured for `Asia/Kolkata`.
- Daily automation sweeps and payroll cutoff times evaluate against IST calendar days.
- Mutations for attendance entry creation validate that direct presence statuses (`P`, `WFH`, `OD`) are `<= today_in_ist`, while permitting advance leave applications.
