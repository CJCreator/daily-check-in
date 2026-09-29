# 0023. Exit Calculations, Statutory Gratuity, and Leave Encashment

Date: 2026-09-16

## Status

Accepted

## Context

Final settlement computation in India encompasses four distinct financial engines:

1. Prorated salary for days served in the exit month.
2. Unavailed leave balance encashment.
3. Notice period shortfall recovery or buyout.
4. Statutory gratuity under the Payment of Gratuity Act 1972.

Different organizations apply distinct corporate policies (e.g. encashing only on Basic vs Gross; using 26 days vs 30 days divisor). Hardcoding these calculations would violate ADR 0021's mandate that no customization decision require a code deploy.

## Decision

1. **Leave Encashment Parameterization**:
   HR defines company-wide encashment policies in `fnf_settings`:
   - `encashment_wage_basis`: `basic_only` (default corporate standard) vs `gross_salary`.
   - `encashment_divisor`: `standard_days` (from team salary rule, e.g. 30 or 26) vs `calendar_days` vs `fixed_30_days`.
     $$\text{Leave Encashment} = \text{Encashed Days} \times \left( \frac{\text{Wage Basis}}{\text{Divisor}} \right)$$

2. **Notice Period Shortfall & Recovery**:
   - Every employee has an assigned `notice_period_days` (default configured in `fnf_settings`, overrideable per employee).
   - $\text{Shortfall Days} = \max(0, \text{Required Notice Days} - \text{Served Notice Days})$.
   - Shortfall recovery is computed on Gross Salary: $\text{Shortfall Days} \times \left( \frac{\text{Gross Salary}}{\text{Divisor}} \right)$.
   - Recovery is deducted as a pre-tax gross earnings adjustment, preventing employees from incurring income tax on docked wages.
   - HR is provided an explicit `Waive Notice Recovery` toggle with mandatory audit reason logging.

3. **Statutory Gratuity Engine**:
   - Automated evaluation under the Payment of Gratuity Act 1972:
     $$\text{Tenure (Years)} = \frac{\text{Last Working Day} - \text{Join Date}}{365.25}$$
     Statutory rounding convention applies: continuous service $>6$ months in the final year rounds up to a completed year.
   - If tenure $\ge \text{min\_years}$ (default `5.0` years), Gratuity is automatically calculated:
     $$\text{Gratuity} = \min\left( \text{Statutory Cap}, \frac{15 \times \text{Last Drawn Basic Wage} \times \text{Completed Years}}{26} \right)$$
   - `fnf_settings` parameterizes: `gratuity_min_years` (default `5.0`), `gratuity_statutory_cap` (default ₹20,00,000), `gratuity_days_multiplier` (default `15`), and `gratuity_month_divisor` (default `26`).
   - HR retains authorized override power to grant gratuity for separation packages below 5 years.

4. **Year-to-Date (YTD) Tax (TDS) Withholding**:
   - System evaluates YTD earnings and tax deducted from prior finalized payroll runs in the financial year.
   - Settlement TDS is estimated against the marginal tax bracket with an HR adjustment seam for investment proof adjustments.

## Consequences

### Positive

- Fully deterministic, self-service financial engine compliant with Indian labour statutes.
- Pre-tax treatment of notice period shortfall prevents unfair employee taxation.
- Complete audit transparency for notice waivers and gratuity exceptions.

### Negative / Trade-offs

- Requires YTD aggregation across all past monthly runs in the active financial year.

## Implementation status (2026-09-29)

- **Applied in:** migration 0019. From-scratch replay of migrations 0000 to 0059 succeeds (`tests/integration/apply-migrations.test.ts`). Whether it is applied in production is confirmed only by `scripts/verify-production.sql`.
- **Verified by:** `src/lib/fnf.ts` (100% line coverage) and the F&F invariant property tests.
- **Caveat:** If TDS alone exceeds the gross settlement the shortfall is dropped rather than raised as a recovery demand. This awaits an owner decision (ledger item B10).
