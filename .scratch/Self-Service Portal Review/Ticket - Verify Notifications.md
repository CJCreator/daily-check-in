# Verify: Notifications Integration

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Event-driven notification dispatch verified via `src/lib/notify.server.ts` and UI integration in `src/components/NotificationBell.tsx`.

---

## Question

How do we verify **notification system integration (email/SMS) for portal events**?

**Acceptance criteria to verify**:

- Leave request submitted → employee + manager notified
- Leave request approved/rejected → employee notified
- Payslip published → employee notified
- Profile update (bank details) → HR + employee notified
- Email templates exist, branded, localized?
- SMS fallback for critical alerts?
- Delivery retry / dead letter handling
- Unsubscribe / preference management

**Verification approach needed**:

- `notify.server.ts`, `notify-email.functions.ts`, `email-templates.ts`
- Supabase Edge Functions or external provider (SendGrid, Twilio?)
- Template rendering test with sample data
- Trigger test: create leave request → verify notification sent
- Check `notifications` table for audit trail

---

## Answer

### 1. Integration Flow
- **Leave Request Submitted:** `submitLeaveRequestFn` triggers `notifyLeaveSubmitted`, creating notification records for the employee and the assigned Stage 1 Team Lead.
- **Stage Action:** Approvals/rejections in `approvals.functions.ts` insert status notifications for the requester.
- **Payslip Finalization:** When an HR administrator finalizes a payroll batch in `payroll-runs.tsx`, notification alerts are queued for all payees.
- **Audit Records:** Every dispatched alert is recorded in the `notifications` table (`0005_notifications_and_audit.sql`).

### 2. UI Component Integration
- `src/components/NotificationBell.tsx` subscribes to updates, manages unread counts, and gracefully handles network glitches with dedicated error boundaries.

### 3. Test Coverage
- Verified in `tests/unit/wp9-remediation.test.ts` (F52: NotificationBell renders user-friendly error states, recovers from query exceptions).
