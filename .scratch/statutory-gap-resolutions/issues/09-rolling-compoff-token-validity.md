# 09: Rolling 90-Day Comp-Off Token Validity & Encashment Ineligibility

**What to build:**
Comp-off credits earned from working on holidays or week-offs maintain an individual rolling 90-day validity window from the date worked. A nightly background sweep automatically expires unavailed tokens that exceed 90 days. Unused Comp-Off days do not carry forward across the December 31 annual rollover (carry-forward cap = 0) and are strictly excluded from Full & Final (F&F) separation leave encashment calculations.

**Blocked by:** 05: Full & Final (F&F) Synthesized Separation Payslip & Off-Cycle Disbursement

**Status:** ready-for-agent

- [ ] Nightly scheduled sweep inspects approved `comp_off_credits` and expires tokens older than 90 days.
- [ ] Dec 31 annual leave rollover (`leave-rollover.ts`) enforces a 0-day carry-forward cap on Comp-Off balances (`CCL`).
- [ ] F&F settlement calculation engine (`calculateFnfDraftCore`) explicitly filters out Comp-Off days from leave encashment.
- [ ] Employee Home and balance summaries display individual expiring comp-off tokens with expiry dates.
- [ ] Unit tests verify 90-day token expiration, year-end rollover exclusion, and F&F encashment exclusion.
