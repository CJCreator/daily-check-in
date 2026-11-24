# 08: Configurable Sandwich Rule for Leave Policies

**What to build:**
A policy parameter `sandwich_rule_enabled: boolean` is added to `leave_rules`, configurable at the organization level with sparse team overrides. When enabled for a leave code, any scheduled week-offs or company holidays falling contiguously between approved leave dates (e.g. leave on Friday and Monday) are treated as deducted leave days rather than paid rest days. When disabled (default), intervening non-working days remain paid rest days.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Add `sandwich_rule_enabled` boolean column to `leave_rules` table and schema.
- [ ] Policies configuration UI in Settings/Policies allows toggling the sandwich rule per code and team.
- [ ] Leave application validation and date expansion inspects the active leave rule.
- [ ] When enabled, intervening week-offs and company holidays generate leave request rows.
- [ ] `computePayslip` evaluates sandwich leave days against available balance or converts to LOP.
- [ ] Unit tests verify sandwich deduction across 5-day, 6-day, and holiday patterns.
