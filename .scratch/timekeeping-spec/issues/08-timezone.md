Status: closed
Type: grilling
Decision: Option A — Timestamps stored in UTC with timezone-aware TIMESTAMPTZ columns in PostgreSQL. Operational timezone standardized to Asia/Kolkata (IST, UTC+5:30) with explicit offset conversion in computeNightMinutesForInterval.

## Question

**Timezone Architecture (UTC Storage, Per-Employee/Team Timezone)**

Current: All times hardcoded to IST (`Asia/Kolkata`) in `worktime.ts` (`istInstant`, `istClock`). Requirements: "Timezone and daylight-saving edge cases for global deployments."

**Decision needed**: Storage, representation, and conversion strategy for global timezone support.

**Options**:

- **A) UTC storage + per-employee/team timezone** (recommended):
  - DB: `check_in_at`, `check_out_at`, `started_at`, `ended_at` remain `timestamptz` (always UTC).
  - New: `employees.timezone` (e.g., 'Asia/Kolkata', 'America/New_York'), `teams.timezone` (default for team). Employee wins over team.
  - Shift times: Store as `time` + `timezone` (e.g., `shift_start_time` = '09:30', `shift_timezone` = 'Asia/Kolkata'). Convert to UTC for comparison.
  - `worktime.ts`: All calculations in UTC; display uses employee's timezone. `istInstant` → `toUtc(date, time, tz)`, `istClock` → `formatInTz(instant, tz)`.
  - DST handled automatically by `timestamptz` + IANA tz database.
- **B) Single operational timezone (IST) + display timezone**: Keep IST for all logic, only convert for display. Simpler but breaks for global teams.
- **C) Per-session timezone**: Each punch carries timezone. Overkill; employee timezone is stable.

**Constraints**:

- Existing data: all `timestamptz` values are IST but stored as UTC (Postgres normalizes). Migration: assume IST for historical rows.
- `work_shift_settings` is org-global; add `timezone` column (default 'Asia/Kolkata').
- RLS unaffected.
- DST transitions: 25h/23h days handled by UTC math.

**Impact**: Schema (employees.timezone, teams.timezone, work_shift_settings.timezone), `worktime.ts` rewrite, `WorkClock.tsx` timezone display, seed/migration for existing data.
