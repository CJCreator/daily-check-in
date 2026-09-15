# 0007: In-App Broadcast Announcements for Prototype Phase

To eliminate the dependency on a verified corporate email sending domain during the prototype phase, we decided to pivot General Announcements to native In-App Broadcast Notifications, disabling external email delivery while ensuring notices reliably reach all targeted employees directly within the application.

## Status

Accepted

## Context

The General Announcement feature was originally designed to dispatch mass emails to employees. However, arbitrary free-text email delivery requires a verified sending domain with configured SPF, DKIM, and DMARC DNS records. Because the project is currently in the prototype stage without an official corporate domain, the email sending function was hardcoded to fail with an error.

## Considered Options

1. **Free sandbox domain (e.g. Resend onboarding@resend.dev)**: Rejected because sandbox domains restrict recipient delivery strictly to the account owner's single verified email address, preventing broadcasts to other employees.
2. **Personal SMTP/Gmail integration**: Rejected due to rate-limiting risks, security credential leakage risks, and Google account policy violations.
3. **In-App Broadcast Notifications**: Deliver announcements directly via the existing `notifications` table and UI notification center. Targeted employees receive in-app alerts with zero domain dependencies or DNS setup.

## Consequences

- The announcement workflow inserts records into `notifications` for each targeted employee.
- The UI clarifies that announcements are published as in-app notifications.
- The hardcoded email failure error is replaced with successful in-app broadcast dispatch.
- External email delivery can be seamlessly re-enabled once a verified production corporate domain is acquired.
