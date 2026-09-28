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
