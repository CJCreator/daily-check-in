# REM-002: Statutory and policy hypotheses memo

Scope: SRV-05, SRV-06, SRV-08, SRV-09, SRV-10 (MASTER_FINDINGS.csv). Decides D7 (ESI persistence, gratuity 4y240d, joiner proration under fixed divisor).
Status of this memo: investigation complete; owner and counsel inputs are listed in section 6.

## 0. Method and caveats

- Code read on the task branch at the commit the worktree was created from. The remediation-plan files (`docs/remediation-plan/*`, `docs/repository-audit/MASTER_FINDINGS.csv`, `HUMAN_APPROVALS_REQUIRED.md`) exist only on `rem/integration-0`; they were read from that branch with `git show`, nothing was checked out or changed there.
- Line numbers below are the current line numbers. Several MASTER_FINDINGS line references have drifted (see section 7).
- Test vectors were produced by running `src/lib/tax.ts` and `src/lib/fnf.ts` directly under Bun (no dependencies, no repo changes). `src/lib/payroll.ts` imports `@/` aliases and `date-fns`, which are not installed in this worktree, so payroll vectors are hand-traced from the cited lines and marked as such.
- Statutory references come from general knowledge of the Indian statutes. They are not verified against current gazettes and must be confirmed by counsel or the payroll-compliance owner before any rule is implemented. No FY 2026-27 statutory values are stated anywhere in this memo (D6).

## 1. Summary

| Finding | Status | Disposition (REM-001) | D7 decision | Owner or counsel input needed |
|---|---|---|---|---|
| SRV-05 FY-2025-26 tax constants used for every run | Confirmed, time-critical | Fix | not D7 (D6 path) | FY 2026-27 slabs, standard deduction, 87A values |
| SRV-06 TDS projection annualises basic/HRA from current month | Confirmed | Fix | not D7 | none |
| SRV-08 gratuity "4y240d" reading | Confirmed as unsupported; rule is documented in code | Enhance (documentation and setting help text only) | Document | counsel: 190/240-day continuous-service test |
| SRV-09 ESI coverage re-tested monthly | Confirmed | Defer | Defer to Batch 4, adopt persistence in principle | compliance: ESI contribution-period rule |
| SRV-10 fixed-divisor proration overpays partial months | Confirmed, wider than the cited case | Fix | Fix (calendar-day denominator for partial periods) | owner: confirm the pay convention before release |
| NEW-REM-002-1 gratuity boundary defect at exact 5 years | Confirmed (new) | Fix | not D7 | none |
| NEW-REM-002-2 hard-coded 87A marginal-relief and cess constants | Confirmed (new) | Fix (with SRV-05) | not D7 | none |
| NEW-REM-002-3 gratuity minimum-years input coerces 0 to 5.0 | Confirmed (new, low) | Fix | not D7 | none |
| NEW-REM-002-4 "Decision D1" comment label collides with HUMAN_APPROVALS D1 | Confirmed (new, docs) | Enhance | not D7 | none |

## 2. SRV-05: income-tax tables keyed to FY 2025-26 with no FY switch

**Current behaviour**
- Slab tables are constants labelled FY2025-26: `src/lib/tax.ts:14-22` (new regime), `:24-29` (old regime). Standard deduction `:31-34`, 87A limits `:36-39`, surcharge brackets `:129`.
- Every consumer reads the constant without an FY argument: slab selection `tax.ts:170` and `:266`, standard deduction `:199`, 87A `:271`.
- The projection entry point `calculateProjectedMonthlyTds` (`tax.ts:314`) has no FY parameter. It is called from `src/lib/payroll.ts:634-646` for every run that has a tax profile.
- The caller already knows the FY. `src/lib/tax-declarations.ts:11-16` (`financialYearOf`) and `resolveTds` at `tax-declarations.ts:201-223` receive `periodEnd`, but do not pass it on.
- Hard-coded values that bypass `SECTION_87A_LIMITS`: marginal relief thresholds `tax.ts:276-280` (1,200,000 and 1,275,000) and the 4% cess `tax.ts:292`. Keying the tables by FY alone would leave these stale (see NEW-REM-002-2).
- No test keys tax values by FY. Nothing fails loudly when a run's FY has no table.
- Time-critical: today is 2026-11-08, which is FY 2026-27 under `financialYearOf`. Any run in that FY is computed with FY 2025-26 tables.

**Statutory reference**: Income-tax Act s.192 (TDS on salary), s.115BAC (new regime), s.87A (rebate), slab and standard-deduction values set annually by the Finance Act. Values for FY 2026-27 are owner input (D6).

**Recommended rule**
- Key slabs, standard deduction, 87A limits, surcharge brackets, and cess by FY (`"2025-26"`, `"2026-27"`, ...). Pass the run's FY from `resolveTds` through `taxProfile`.
- If no table exists for the run's FY, raise an attention item and block finalise. Never reuse the previous FY silently (D6).
- Move the marginal-relief thresholds and cess rate into the FY table.
- Do not enter FY 2026-27 values in code. Owner supplies them (D6).

**Test vectors (run, FY 2025-26 tables, current code)**
- New regime, gross 15,00,000, no declarations: net taxable 14,25,000; slab tax 93,750; 87A 0; cess 3,750; total 97,500 (`tax.ts` run).
- Expected after the fix: same output for `"2025-26"`; for `"2026-27"` with no table, an attention item and no TDS figure.

**Finding status**: Confirmed.
**Disposition**: Fix (urgent). Rationale: current runs in FY 2026-27 use FY 2025-26 slabs, so TDS is mis-projected now. Implement the D6 table structure first.

## 3. SRV-06: TDS projection annualises basic and HRA from the current month only

**Current behaviour**
- Projected gross uses actuals plus remaining months: `tax.ts:344` (`ytdGross + currentMonthGross * monthsRemaining`).
- Basic and HRA are not projected the same way. They are the current month times 12: `tax.ts:346-351` (`annualBasic = basicMonthly * 12`, `annualHra = hraM * 12`).
- The call into the annual calculation uses these values: `tax.ts:353-359`. Exemptions depend on them: HRA cap `tax.ts:96-97` (40% or 50% of annual basic), NPS cap `tax.ts:252-256`.
- Data needed for a consistent projection is already available: `YtdTotals` has `basic` and `hra` (`src/lib/tax-declarations.ts:125-131`). `resolveTds` (`tax-declarations.ts:216-222`) passes only `ytdGross` and `ytdTdsDeducted`, so the basic/HRA data is dropped.
- Form 16 already uses YTD basic and HRA: `tax.ts:489-496`. The projection and Form 16 therefore disagree.
- The finding cited `tax.ts:363-369`. The current lines are `:346-351`.

**Statutory reference**: Income-tax Act s.192 (tax is estimated on the expected annual income). The estimate should use the same basis as the year's actuals.

**Recommended rule**
- `annualBasic = ytd.basic + basicMonthly * monthsRemaining`; `annualHra = ytd.hra + hraMonthly * monthsRemaining`. Pass `ytd.basic` and `ytd.hra` through `taxProfile`.
- Fall back to the current-month annualisation only when YTD basic is missing, and record that as an attention item.

**Test vectors**
- Setup: old regime, non-metro, rent 6,00,000 p.a. Apr-Dec gross 1,00,000/month (basic 45,000, HRA 18,000). From Jan: basic 50,000, HRA 20,000. Monthly gross 1,00,000 (projected gross 12,00,000).
- Current code (run): annual basic used 6,00,000; HRA exemption 2,40,000; annual tax 98,280; monthly TDS 32,760 (98,280 / 3).
- Consistent annualisation (run): annual basic 5,55,000 (4,05,000 YTD plus 1,50,000); HRA exemption 2,22,000; annual tax 1,02,024; monthly TDS 34,008.
- Under-deduction over the remaining 3 months with current code: 3,744 in total (1,248 per month).

**Finding status**: Confirmed.
**Disposition**: Fix. Small wiring change (the fields exist). P3 severity is fine, but the Form 16 and projection mismatch should be closed in the same change.

## 4. SRV-08: gratuity eligibility uses fractional years; "4y240d" reading

**Current behaviour**
- Tenure: `src/lib/fnf.ts:146-153` (`totalDays / 365.25`; `completedYears` is fractional; `roundedYears` adds one year if the remainder is over 180 days).
- Eligibility: `fnf.ts:183`, `completedYears < minYears`. The threshold is an admin setting, `gratuity_min_years`, default 5.0 (`fnf.ts:44`, `:57`; set at `fnf.functions.ts:174` and `:190`).
- The code already documents the rule: `fnf.ts:130-134` ("4 years 7 months is 4.something, not 5"). `tests/unit/fnf.test.ts:62-90` pins that rule.
- The cited `fnf.ts:194` is `resolveDivisor` (notice and encashment divisor), not the gratuity comparator.
- Vector (run): join 2020-09-01, LWD 2025-04-29 (4y 240d): completed 4.657 years, rounded 5. Eligibility at 5.0: not eligible (0). At 4.0: eligible, amount 15 x 50,000 x 5 / 26 = 1,44,230.77.
- A "4 years 240 days" eligibility rule cannot be expressed in the code. The only way to approximate it is a setting of 4.66 years.

**Statutory reference**: Payment of Gratuity Act 1972 s.4(1) (five years of continuous service), s.4(3) (part of a year over six months counts as a full year; cap). The 190-day (240 days for underground mines) figure in s.2A defines one year of continuous service. It is not a tenure extension. Confirm with counsel.

**Recommended rule**
- Adopt the current fractional-year rule for the 5-year test, with the defect in NEW-REM-002-1 fixed (anniversary-based comparison).
- Do not adopt a "4y240d" reading. If the company policy differs from the Act, it is a policy setting, not a code rule.
- Document in the F&F settings help text: eligibility is the number of years set in `gratuity_min_years`, measured to the last working day; amount uses the Act's rounding.
- Counsel to confirm whether the 190-day continuous-service test should be applied per year (see NEW-REM-002-1, and the open item in section 6).

**Test vectors**: see the vectors above, plus NEW-REM-002-1.

**Finding status**: Confirmed as unsupported. The "4y240d" phrasing is not a rule in the code or, as far as this memo can tell, in the Act.
**Disposition**: Enhance (documentation and help text). Rationale: the existing behaviour is consistent with the Act except for the boundary defect, which is fixed separately.

## 5. SRV-09: ESI coverage re-tested on each month's gross

**Current behaviour**
- ESI is evaluated per payslip: `src/lib/payroll.ts:602-609`. Eligibility is `gross <= esi_wage_ceiling` (default 21,000), where gross is after LOP (`payroll.ts:577-587`).
- No contribution-period state exists. A search for `contribution_period`, `esi_period` and `half-year` in `src` and `supabase` returned nothing.
- Existing tests check one month's gross only: `tests/unit/payroll.test.ts:228-256`.

**Hand-traced vector** (payroll.ts, not executed; ESI 0.75%, ceiling 21,000, 30-day divisor):
- Month 1: gross 20,000, covered, ESI 150.00.
- Month 2: salary raised to 22,000, no LOP: gross 22,000, not covered, ESI 0.
- Month 3: same 22,000 salary with 3 LOP days: gross about 19,800 (22,000 - 3 x 733.33), covered, ESI about 148.50.
- The same employee is covered or not depending on LOP days in the month.

**Statutory reference**: ESI Act 1948 s.2(9) (contribution period, half-yearly ending 30 Sept and 31 March) and s.39 (contributions). Under the scheme's practice, coverage once established continues to the end of the contribution period even if wages move above the ceiling. Confirm the exact rule with counsel or the ESI compliance owner before implementing.

**Recommended rule**
- Store ESI coverage per employee per contribution period. Evaluate coverage at the first month of the period, and carry it forward to the period's end.
- Coverage ends at the period boundary (or on exit).
- Until the rule is confirmed, add an attention item when an employee's ESI status changes within a contribution period, so payroll reviews it.

**Finding status**: Confirmed.
**Disposition**: Defer (D7). Adopt the persistence principle in Batch 4, after counsel confirms the contribution-period rule. Effort M, as the finding states. The finding's cited `payroll.ts:535-540` is the casual-leave block; the ESI code is `:602-609`.

## 6. SRV-10: fixed-divisor proration overpays partial months

**Current behaviour** (hand-traced, `src/lib/payroll.ts`)
- Divisor under `fixed_standard_days` (the default): `payroll.ts:562`, fixed at `standard_days_per_period` (30).
- Partial periods are prorated by `perDay * payable` only when `isFullPeriod` is false: `payroll.ts:573-580`. `fullPeriod` is false for a mid-period start or exit: `payroll.functions.ts:846-853`.
- Case: base 30,000, joiner on 2 January (31-day month), 30 scoped days, all payable. `perDay = 1,000`, gross = 30,000. Under a calendar-day denominator of 31 the gross is 29,032.26. Overpayment: 967.74. A leaver on 30 January gives the same result.
- Wider pattern: any partial month in a 31-day month is priced at 30 days. Joiner on 15 January (17 scoped days): gross 17,000, against 16,451.61 on a 31-day denominator (overpayment 548.39).
- Existing tests do not cover the 30-of-31 case. `tests/unit/payroll.test.ts:476-484` uses 16 scoped days; `:809-830` uses 15 days in a 31-day month with a fixed divisor and expects 15,000 (no overpayment there, because the divisor is 30 and the days are 15).
- The finding cited `payroll.ts:488-510`. The current lines are `:548-580`, with the D1 doc comment at `:566-572`.

**Statutory reference**: none. This is a company pay convention, not a statutory divisor. Owner decides (D7).

**Recommended rule**
- For partial periods (`fullPeriod` false), use the calendar days in the period as the denominator under any strategy. This makes the fixed-divisor path agree with `actual_calendar_days` for partial months. Full months keep the current behaviour (D1 in payroll comments).
- Owner confirms the convention before release, because it changes pay for affected joiners and leavers.

**Test vectors**
- Joiner 2 Jan, base 30,000, 30 payable days, 31-day month: expected 29,032.26 (current 30,000).
- Joiner 15 Jan, base 30,000, 17 payable days: expected 16,451.61 (current 17,000).
- Full January, 31 payable days: 30,000 (unchanged).

**Finding status**: Confirmed, and wider than the cited case.
**Disposition**: Fix (D7 decision: calendar-day denominator for partial periods). Owner must confirm the convention before the change ships.

## 7. New issues found during the investigation

- **NEW-REM-002-1 (relates SRV-08)**: gratuity eligibility denies an employee with exactly five calendar years when the window holds one 29 February. `fnf.ts:151` (`totalDays / 365.25`) and `fnf.ts:183`. A 5-year window with one 29 February is 1,826 days, which is 4.99932 years. Vector (run): join 2020-09-01, LWD 2025-09-01: eligible at 5.0 = no (0). A window with two 29 Februaries (2019-09-01 to 2024-09-01, 1,827 days) is eligible. Recommended fix: compare the LWD with the join date plus `minYears` in calendar terms, not fractional days. Existing tests call `computeGratuity` with supplied years (`fnf.test.ts:22-60`), and the date-path test uses a 6.6-year window (`fnf.test.ts:86`), so the boundary is untested. Disposition: Fix.
- **NEW-REM-002-2 (relates SRV-05)**: 87A marginal-relief thresholds (`tax.ts:276-280`) and the 4% cess (`tax.ts:292`) are hard-coded and bypass `SECTION_87A_LIMITS`. Any FY keying of SRV-05 must include them. Disposition: Fix with SRV-05.
- **NEW-REM-002-3 (relates SRV-08)**: `fnf.functions.ts:190` uses `Number(input.gratuity_min_years || 5.0)`, so an explicit 0 is saved as 5.0. Line 174 reads the stored value without this coercion. Disposition: Fix (one-line change, low severity).
- **NEW-REM-002-4 (relates SRV-10)**: the payroll code comments use "Decision D1" for the proration rule (`payroll.ts:566`, `:572`; `payroll.functions.ts:846`). HUMAN_APPROVALS D1 is the admin/hr_admin capability split. Disposition: Enhance (rename the comment label).

Line-reference drift in MASTER_FINDINGS.csv: SRV-06 cited `tax.ts:363-369` (now `:346-351`); SRV-08 cited `fnf.ts:161-164, 194` (gratuity comparator is `:183`, `:194` is `resolveDivisor`); SRV-09 cited `payroll.ts:535-540` (now `:602-609`); SRV-10 cited `payroll.ts:488-510` (now `:548-580`). SRV-05 `tax.ts:14-41` is accurate.

## 8. Owner and counsel inputs

1. FY 2026-27 slabs, standard deduction, 87A and surcharge values (D6). Owner supplies. Do not enter in code until supplied. Until then, runs in FY 2026-27 should raise an attention item (urgent, SRV-05).
2. Pay convention for partial periods under the fixed divisor (SRV-10). Owner confirms calendar-day denominator before release.
3. ESI contribution-period rule (SRV-09). Compliance or counsel confirms before Batch 4.
4. Continuous-service test for gratuity: whether the 190-day (240-day underground) per-year test is applied (SRV-08). Counsel confirms. The memo does not adopt "4y240d".

## 9. Acceptance check (spec)

- Memo per item with current behaviour, line refs, statutory reference, recommended rule, and test vectors: met (sections 2-6; vectors for SRV-05, 06, 08, 10, NEW-REM-002-1; hand-trace for SRV-09 and SRV-10).
- Each item marked Fix, Defer or Won't fix for REM-001: met (section 1; SRV-08 is Enhance, the other items are Fix or Defer).
- No FY 2026-27 figures entered (D6): met.
- D7 decided: met (section 1 column "D7 decision").
