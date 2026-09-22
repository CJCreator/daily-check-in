# Audit configuration creation and rule interactions

Type: research
Status: resolved
Blocked by: none

## Question

Does configuration behave coherently? Trace: attendance code creation → Auto-Scaffolded Approval Chain generation; leave rule setup (allowance/quota/carry-forward/balance check) vs Leave Accrual and Leave Rollover on Dec 31; Sparse Rule Inheritance (team override nullable fields falling back to org default); Holiday Payroll Guardrail (no holiday edits inside covered periods); statutory parameterization (PF/ESI rates and ceilings) propagation into payroll math. Look for: approval-required codes saved without a chain (no scaffold), rule changes mid-period silently altering open runs, sparse overrides resolving to null at calculation time, guardrail permitting edits that then break a published run's reproducibility.

## Answer

### F1 — HIGH: Leave Rules are dead configuration

The HR Settings screen ("Leave Rules & Allowances") writes `leave_rules` rows (`saveLeaveRule`, `settings_.organization.tsx:220,1446`) with monthly allowance, annual quota, carry-forward cap, `requires_balance_check`, and `policy_warning_threshold` per code+team. **Nothing in the codebase reads them** — verified by search: the only references to `leave_rules` are the CRUD functions themselves. Not submission (no balance check — ticket 01 F2), not payroll's excess-CL math (uses `salary_rules.cl_monthly_allowance`, and never passes `availableLeaveBalance` — ticket 04 F2), not rollover (uses `salary_rules.max_cl_carry_forward`), not any Policy Threshold alert. The glossary's Leave Rule ("supporting org default and team-level overrides") is config theater. Corollary: the ledger's `accrued_days` is never incremented by any accrual job — the only writers are initialization (0), annual rollover, and HR manual edits — so even the balance surfaces read mostly zeros. The entire Leave Rule engine (accrual, balance enforcement, thresholds) is unimplemented behind a working admin UI.

### F2 — MEDIUM: Auto-scaffold creates the TL-only chain the domain rules warn against

`codes.tsx:117-133` scaffolds an org-default chain with a single `team_lead` stage (`timeout_days: 2`) when an approval-required code is saved without one. Because `FINALIZING_ROLES` includes `team_lead`, this passes `validateChain` — but it is exactly the configuration the module's own comment disclaims and ticket 01's F9 flags: TL absent → stage skips → no next stage → auto-approved with no manager/HR review after 2 days. Wherever ticket 09 decides F9, the scaffold is the code that manufactures the trap.

### F3 — MEDIUM: Holiday Payroll Guardrail is absent

`saveCompanyHoliday`, `deleteCompanyHoliday`, and `bulkImportCompanyHolidays` (`holidays.functions.ts`) perform no check against `payroll_runs` — nothing prevents editing or deleting a holiday inside a period covered by a finalized (or actively-computed draft) run, which the glossary's Holiday Payroll Guardrail explicitly locks. Published payslips store numbers so they can't silently change, but a draft run being calculated against a calendar HR is concurrently mutating, and the holiday record backing a finalized run's justification can vanish — the documented freeze does not exist.

### Verified sound

- **Sparse Rule Inheritance**: `toParams` falls back null-safe (org default per field, team→org→DEFAULT chain); `createPayrollRun` preserves NULLs so inheritance isn't pinned to zero; team overrides resolve at calculation from the run snapshot. No null-resolution hole found.
- **Statutory parameterization**: PF/ESI rates + ceilings and week-off patterns snapshot into `rule_snapshot` and propagate into `computePayslip` (the production-audit gap is fixed). Mid-period rule changes cannot alter an existing run — the snapshot insulates it, matching the Comprehensive Run Snapshot Protection convention.
- **Chain scaffold existence guarantee**: an approval-required code without a chain gets one; the "No approval route configured" hard block at submission covers any residual gap (still a stuck-config UX, but safe).
