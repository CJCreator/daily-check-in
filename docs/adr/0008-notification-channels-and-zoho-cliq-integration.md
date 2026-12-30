# 0008: Notification channels and Zoho Cliq integration

We keep the in-app notification center as the system of record and forward selected events to a Zoho Cliq webhook using fixed, sanitized messages.

## Status

Accepted

## Context

In-app rows in `notifications` require users to open the application to see updates. Approvers missed waiting requests, and staff did not get out-of-band alerts when payroll runs or announcements were ready. Because the organization uses Zoho Cliq internally and does not rely on a verified free-text email domain or SMS gateway, an incoming webhook provides immediate alerts without leaking employee data to a shared chat channel.

## Considered options

1. **In-app only**: Keep notifications inside the database only. Rejected because approvals stalled until users checked the app.
2. **Transactional email or SMS**: Rejected due to missing verified domain setup and SMS gateway cost.
3. **Zoho Cliq webhook with fixed strings**: Send sanitized event pings to `ZOHO_CLIQ_WEBHOOK_URL` alongside in-app inserts.

## Consequences

- `src/lib/notify.server.ts` sends Zoho Cliq webhook pings for four fixed event types: `approval_waiting`, `payroll_ready`, `announcement`, and `generic`.
- Outbound webhook text uses fixed strings only. It never includes employee names, dates, notes, reasons, PII, or other free text.
- Calls use `ZOHO_CLIQ_WEBHOOK_URL` with a 3-second timeout (`CLIQ_WEBHOOK_TIMEOUT_MS = 3000`).
- HTTP failures, timeouts, and thrown errors redact the webhook URL, return `false`, and write an `audit_logs` entry with action `zoho_cliq_webhook_failed`.
- The in-app `notifications` table remains the historical record for individual users.
