Status: closed
Type: grilling
Decision: Option A — Configured statutory Indian compliance defaults in DEFAULT_RULE (Factories Act: 9h daily, 48h weekly, double-rate OT multiplier 2.0x, night shift window 22:00–06:00), allowing team-level overrides in salary_rules.

## Question

**Compliance Configuration (Indian Defaults + Team Override)**

Requirements: "wage-and-hour laws (overtime thresholds, meal/rest break rules)". Current: `DEFAULT_RULE` in `payroll.ts` has Indian PF/ESI/PT defaults. No break rules, OT thresholds in `RuleParams`.

**Decision needed**: Where to put compliance config, what's configurable, jurisdiction scope.

**Options**:

- **A) Extend `RuleParams` with compliance fields, Indian defaults in `DEFAULT_RULE`** (recommended):
  - Add to `RuleParams`:
    - `ot_daily_threshold_hours` (default 9) — Factories Act
    - `ot_weekly_threshold_hours` (default 48) — Factories Act
    - `ot_multiplier` (default 1.5) — 2x for holiday OT
    - `break_after_hours` (default 5) — 30 min break after 5h work
    - `break_duration_minutes` (default 30)
    - `spread_over_hours` (default 10.5) — max spread including breaks
    - `weekly_off_min_hours` (default 24) — continuous weekly rest
    - `night_shift_hours` (default [22, 6]) — for premium
    - `compliance_jurisdiction` (default 'IN') — future-proof
  - Team override via `salary_rules` (sparse inheritance from org)
  - `worktime.ts` enforces break rules (auto-insert break if missing), validates spread-over
  - Payroll OT calc uses thresholds
  - Out of scope: multi-jurisdiction `compliance_profile` table (future)
- **B) Separate `compliance_rules` table**: Per-jurisdiction, versioned. Over-engineered for now.
- **C) Hardcode in `worktime.ts`/`payroll.ts` with constants**: Not configurable, violates "per policy rules" requirement.

**Constraints**:

- Sparse inheritance: team rules inherit unspecified from org
- `DEFAULT_RULE` is the Indian baseline
- Break enforcement: `worktime.ts` can auto-create break entry if shift > threshold and no break logged
- Spread-over validation: flag in reconciliation if exceeded

**Impact**: `RuleParams`, `DEFAULT_RULE`, `salary_rules` migration, `worktime.ts` break enforcement, payroll OT, reconciliation flags.
