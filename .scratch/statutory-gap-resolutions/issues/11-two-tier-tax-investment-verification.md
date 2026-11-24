# 11: Two-Tier Tax Investment Verification (Provisional vs Audited Proofs)

**What to build:**
The employee tax declaration module transitions to a two-tier model distinguishing `declared_amount` (provisional planned investments, April–December) from `verified_amount` (HR-audited documentary proofs, January–March). Employees upload investment proofs to an audited declaration ledger. A company-configured verification cutoff date (e.g., February 15) switches TDS calculation from declared amounts to verified amounts. Any declared deductions lacking HR-verified proofs automatically drop to zero post-cutoff, triggering automatic TDS shortfall recovery before the financial year closes.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Extend `employee_tax_declarations` schema to store both `declared_amount` and `verified_amount` per section (80C, 80D, HRA, etc.) along with attached proof document IDs.
- [ ] Self-service tax portal supports proof uploads; HR Admin tax review hub supports approving, rejecting, or adjusting verified amounts.
- [ ] Add `tax_verification_cutoff_date` to company settings.
- [ ] `calculateProjectedMonthlyTds` projects from `declared_amount` before cutoff and strictly from `verified_amount` after cutoff.
- [ ] Monthly payroll recalculates TDS in Q4 to recover shortfalls smoothly across remaining months.
- [ ] Unit tests verify provisional TDS calculation, proof verification status transitions, and post-cutoff shortfall recovery.
