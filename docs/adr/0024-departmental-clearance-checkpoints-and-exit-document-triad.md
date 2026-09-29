# 0024. Departmental Clearance Checkpoints, Negative Balance Demand, and Exit Document Triad

Date: 2026-09-16

## Status

Accepted

## Context

Prior to disbursing final dues, organizations conduct departmental clearances (IT hardware recovery, corporate credit cards, security tokens, knowledge transfer). Furthermore, when deductions/recoveries exceed earnings, the settlement produces a negative balance that payroll disbursers cannot process electronically. Finally, exiting employees require formal separation artifacts on official letterhead.

## Decision

1. **Configurable Clearance Checkpoints**:
   - HR manages a template catalog of departmental checkpoints (`clearance_checkpoints_catalog`) covering standard departments: `IT Assets`, `Finance & Accounts`, `Administration & Security`, and `Operations / KT`.
   - When an employee enters `clearance_pending`, checkpoints are scaffolded into `fnf_clearances`.
   - Each checkpoint tracks `status` (`pending`, `cleared`, `waived`), `cleared_by` (employee ID), optional `recovery_amount`, and explanatory notes.
   - Any recorded `recovery_amount` (e.g. unreturned hardware replacement fee) automatically rolls into F&F deductions.

2. **Negative Balance Floor & Formal Recovery Demand Notice**:
   - If total deductions and recoveries exceed earnings:
     $$\text{Deficit} = \text{Deductions} - \text{Earnings} > 0$$
     $$\text{Net Settlement Payable} = \max(0, \text{Earnings} - \text{Deductions}) = ₹0.00$$
   - The deficit is booked as `recovery_demand_amount`.
   - The system automatically generates a formal **Recovery Demand Notice** detailing itemized dues payable back to the company by the departing employee.

3. **Triad of Exit Documents**:
   Generated using our high-contrast typographic PDF letterhead engine (`src/lib/pdf.server.ts`):
   - **F&F Settlement Statement**: Authoritative breakdown of prorated salary, leave encashment, gratuity, notice recovery, clearance deductions, TDS, and net payable (or recovery demand).
   - **Relieving & Experience Certificate**: Official verification of designation, date of joining, last working day, and successful relief from all organizational duties.
   - **No Dues Clearance Certificate**: Itemized certificate confirming full departmental clearance and asset handover.

## Consequences

### Positive

- Prevents banking transfer failures caused by negative settlement amounts while establishing a legally enforceable debt claim.
- Full accountability for physical asset recovery before final financial lock.
- Instantaneous self-service generation of all three primary separation artifacts.

### Negative / Trade-offs

- Clearance checkpoints require administrative updating before F&F can be finalized.

## Implementation status (2026-09-29)

- **Applied in:** migration 0019 (`clearance_checkpoints_catalog`, `fnf_clearances`). From-scratch replay of migrations 0000 to 0059 succeeds (`tests/integration/apply-migrations.test.ts`). Whether it is applied in production is confirmed only by `scripts/verify-production.sql`.
- **Verified by:** The finalise-time clearance gate in `src/lib/fnf.functions.ts`; who can see clearances is pinned by `tests/integration/real-db-fnf-notifications-access.test.ts`.
