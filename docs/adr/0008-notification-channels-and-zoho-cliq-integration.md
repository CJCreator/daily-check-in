# 0008: Notification Channels and Zoho Cliq Integration

To bridge the gap between in-app notifications and real-time out-of-band communication without requiring a verified email domain or SMS gateway, we decided to maintain the in-app notification center as the primary channel while integrating Zoho Cliq webhooks for priority operational alerts (pending approvals and payroll readiness).

## Status

Accepted

## Context

All notifications in the system were previously written strictly to the database `notifications` table for in-app display. Approvers who did not proactively open the app had no external notification of pending requests, and employees received no external notification when payslips were published. Because the organization uses Zoho Cliq as its internal communication tool and does not possess a verified email sending domain during this prototype phase, webhook-based chat integration provides an immediate, zero-cost out-of-band communication bridge.

## Considered Options

1. **In-app only**: Continue with purely in-app notifications. Rejected because pending approvals would frequently stall and hit timeout limits due to lack of approver awareness.
2. **Transactional Email / SMS**: Rejected due to lack of verified corporate domain, SMS gateway costs, and prototype status.
3. **Zoho Cliq Webhook Integration**: Dispatch notifications to configured Zoho Cliq channel webhooks (e.g. HR alert channel, manager approval pings) alongside existing in-app notification inserts.

## Consequences

- Server function `notify()` in `src/lib/notify.server.ts` will trigger Zoho Cliq webhook calls for priority events: `approval_waiting` and `payroll_ready`.
- Environment variable `ZOHO_CLIQ_WEBHOOK_URL` stores the incoming webhook endpoint.
- In-app notification center remains the single source of truth for employee-level historical notifications.
