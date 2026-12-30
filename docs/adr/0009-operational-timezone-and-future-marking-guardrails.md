# 0009: Operational timezone and future-marking guardrails

We standardize calendar day boundaries, "today" cutoffs, and scheduled jobs on `Asia/Kolkata` (IST, UTC+5:30). The backend also blocks non-leave presence entries for future dates.

## Status

Accepted

## Context

Previously, client components used the browser clock to compute "today" while server functions used UTC (`toISOString().slice(0, 10)`). Between 00:00 and 05:30 IST, the server lagged by 5.5 hours, which truncated payable days in early-morning payroll runs. Future-date blocking was also enforced only by disabling UI controls.

## Considered options

1. **UTC server timezone**: Keep using raw UTC dates. Rejected due to daily midnight date skew for an India-based operation.
2. **Per-employee timezone setting**: Store a timezone per employee row. Rejected as unnecessary overhead because operations and statutory rules run in India.
3. **Single operational timezone (`Asia/Kolkata`)**: Normalize server and client date helpers to `Asia/Kolkata`.

## Consequences

- `src/lib/timezone.ts` formats and parses date boundaries with `Intl.DateTimeFormat` configured for `Asia/Kolkata` (commit `19223e5` dropped `date-fns` and `date-fns-tz`).
- Scheduled jobs and payroll cutoff checks evaluate IST calendar days.
- Attendance mutations validate that direct presence codes (`P`, `WFH`, and `OD`) are on or before today in IST. Advance leave requests remain allowed.
