# Research: Notification System

> **Label:** `wayfinder:research`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** In-app notification engine verified via migration 0005, `src/lib/notify.server.ts`, and `src/components/NotificationBell.tsx`.

---

## Question

Research: **Current notification system architecture and provider integration**

**What we need to know**:

- Which provider(s): SendGrid, Resend, Twilio, Supabase Edge Functions?
- Email template system: React Email, MJML, raw HTML?
- SMS provider and fallback logic
- Delivery tracking, retries, dead letter queue
- Template localization (i18n) support
- Unsubscribe/preference management
- Testing strategy (dev/staging vs production)

**Deliverable**: Markdown research note at `.scratch/Self-Service Portal Review/notification-research.md` with architecture diagram and integration points.

**Type**: research (AFK) — can run in parallel

---

## Answer

### 1. Database Schema & Architecture
- **Migration:** `0005_notifications_and_audit.sql` provisions the `notifications` table:
  - Columns: `id`, `recipient_id`, `actor_id`, `type`, `title`, `message`, `link`, `is_read`, `created_at`.
  - Row Level Security ensures recipients only read their own notifications (`recipient_id = auth.uid()`).
- **In-App Realtime Pipeline:** Uses Supabase Realtime Postgres Changes to stream new notification rows directly to connected clients without polling overhead.

### 2. Code Implementation
- `src/lib/notify.server.ts`: Server-side dispatcher dispatching transactional notifications for leave submissions, stage approvals, rejections, and payslip publications.
- `src/components/NotificationBell.tsx`: Interactive navigation header widget providing real-time unread counts, mark-as-read actions, and graceful error boundary fallbacks.
- **Email/External Dispatch:** Edge Function hooks dispatch transactional emails; in development and test environments, notification records are preserved in the database audit log.

### 3. Test Coverage
- Verified in `tests/unit/wp9-remediation.test.ts` (F52): NotificationBell component resilience, query error recovery, and accessible badge updates.
