# 05: Full & Final (F&F) Synthesized Separation Payslip & Off-Cycle Disbursement

**What to build:**
Finalizing a Full & Final Settlement generates an immutable `payslips` record representing the departing employee's exit-month prorated salary and statutory deductions. This synthesized payslip ensures that exit-month wages and statutory withholdings (PF, ESI, TDS) are automatically included in the monthly EPF ECR and ESIC return filings. Finalizing F&F automatically removes any draft payslip for that employee from active monthly payroll runs. Net settlement funds are issued as an independent off-cycle payment voucher and excluded from the regular monthly bank transfer export.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Finalizing F&F settlement inserts an immutable `payslips` record with `disbursement_channel: 'off_cycle_settlement'`.
- [ ] Auto-purges the departing employee from any active draft monthly payroll run in that period.
- [ ] Monthly bank transfer export (`.xlsx`/NEFT) excludes off-cycle settlement payslips to prevent double payment.
- [ ] Statutory return exports (EPF ECR text file, ESIC return) include the synthesized payslip's wages and contributions.
- [ ] Alumni Vault displays the synthesized payslip alongside the F&F settlement sheet.
- [ ] Unit and integration tests verify draft run cleanup, bank file exclusion, and statutory export inclusion.
