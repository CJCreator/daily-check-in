# 18 — Notification deep links and visible polling

**What to build:** Notifications that carry exact entity destinations and open the relevant request or run,
with polling only while the tab is visible.

**Blocked by:** 16 — Approvals batch-first interaction; 02 — Staging and production schema baseline.

**Status:** resolved

**Slice:** Approver

- [x] Every notification type maps to a valid destination and opens the exact request or run.
- [x] Deleted or stale entities fall back safely without a dead end.
- [x] Clicking marks the notification read and preserves unread counts across tabs.
- [x] Polling runs only while the tab is visible; returning to the tab refreshes once.
- [x] No notification mixes an employee identifier into a field expecting another entity type.
- [x] Tests cover every type, stale entities, read state, and visibility.

## Resolution
1. Created `getNotificationDestination` in `src/lib/notifications.ts` mapping each notification type to its exact entity destination:
   - `request_stage`, `request_approved`, `request_rejected` -> `/requests?id={entityId}`
   - `approval_waiting`, `approval_escalated` -> `/approvals?id={entityId}`
   - `payslip_published` -> `/my-payslips?id={entityId}`
   - `payroll_ready` -> `/payroll-runs?id={entityId}`
   - `account_first_login` -> `/employees?id={entityId}`
   - `work_checkin_reminder`, `work_checkout_reminder` -> `/mark`
2. Implemented strict entity-type validation preventing employee identifiers from being mistakenly injected into leave request or payroll run fields, with safe fallbacks to base routes on stale/missing entities.
3. Implemented visibility-aware polling in `src/components/NotificationBell.tsx`: active polling (60s) runs strictly while `document.visibilityState === 'visible'`; returning to the tab refreshes unread items once immediately.
4. Added optimistic read mutations in `NotificationBell` ensuring the unread badge and list update immediately on click without flickering.
5. Added unit test suite in `tests/unit/notification-deep-links.test.ts` validating all entity destinations, stale entity fallbacks, type isolation, and default routing.
