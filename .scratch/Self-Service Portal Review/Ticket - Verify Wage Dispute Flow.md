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
