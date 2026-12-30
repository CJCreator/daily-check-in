# 0007: In-app broadcast announcements

We deliver general announcements as in-app notifications in `notifications` paired with an optional fixed-string Zoho Cliq ping. Announcements do not send arbitrary free-text email.

## Status

Accepted

## Context

General announcements originally targeted mass email delivery. Sending arbitrary free-text email requires a verified corporate sending domain with SPF, DKIM, and DMARC records. Without that domain configured, the email path failed unconditionally.

## Considered options

1. **Email sandbox domain (for example, `onboarding@resend.dev`)**: Rejected because sandbox domains restrict delivery to the single verified account owner address.
2. **Personal SMTP or Gmail relay**: Rejected due to rate limits, credential exposure, and provider policy violations.
3. **In-app notifications with fixed-string chat ping**: Insert announcement rows into `notifications` for targeted employees and optionally send a fixed, sanitized alert to Zoho Cliq.

## Consequences

- Announcements insert rows into `notifications` for each targeted employee.
- `src/lib/email-templates.ts` and `src/lib/notify.server.ts` support announcements as in-app delivery and a fixed-string Zoho Cliq ping (`announcement`) with no free text, names, or PII.
- The UI notes that announcements are published as in-app notifications.
- External email broadcast can be enabled later once a verified corporate domain is configured.
