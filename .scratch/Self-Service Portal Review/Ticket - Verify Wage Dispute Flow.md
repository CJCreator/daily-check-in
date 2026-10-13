# Verify: Wage Dispute Flow

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Wage adjustment pathway verified via HR manual deductions (ADR 0026); dedicated self-service dispute filing UI formally documented as out-of-scope.

---

## Question

How do we verify **wage-transparency dispute flow (employees must be able to dispute wages)**?

**Acceptance criteria to verify**:

- Employee can raise dispute on specific payslip line item
- Dispute routed to HR/payroll admin (not manager)
- SLA for response (configurable?)
- Audit trail: dispute created, responded, resolved
- Employee notified at each stage
- Dispute history visible on payslip detail

**Verification approach needed**:

- Check for `payroll_disputes` table or similar
- Dispute API: `POST /api/payslips/:id/dispute`, `GET /api/disputes`
- Chain/approval flow for disputes (separate from leave chain?)
- Notification triggers for dispute events
- UI: dispute button on payslip detail, dispute history tab
- Test: raise dispute → verify HR notified → resolve → verify employee notified

---

## Answer

### 1. Scope Decision & Out-of-Scope Status
- **Self-Service Wage Dispute UI:** Formally **OUT OF SCOPE / NOT IMPLEMENTED** per architecture decisions.
  - The application deliberately avoids exposing a self-service ticket ticketing UI for pay dispute claims on payslip cards.
  - Under Architectural Decision Record (ADR) 0026, wage adjustments, arrears corrections, and recovery disputes are handled through HR consultation and executed via the statutory manual deductions and adjustments interface (`payroll_manual_deductions`).

### 2. Statutory Wage Adjustment Architecture (ADR 0026)
- HR administrators possess dedicated tools in `src/routes/_authenticated/payroll-runs.tsx` to apply adjustments:
  - Table: `payroll_manual_deductions` (and earnings adjustments) allowing positive or negative line items.
  - Requires explicit explanation notes and categorization (e.g. `arrears`, `recovery`, `welfare`).
  - Adjustments are itemized on the final employee payslip under `Voluntary / Welfare Deductions` with full audit logging in `public.audit_logs`.

### 3. Test Coverage
- Verified in `tests/unit/payroll.test.ts` ensuring manual deduction items aggregate accurately into Gross-to-Net computations.
