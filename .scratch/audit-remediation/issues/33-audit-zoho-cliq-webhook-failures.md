# Ticket 33: Record Zoho Cliq Webhook Outbound Failures to audit_logs

**Phase:** Phase 4: Architectural Realignment & SSR Optimization  
**Priority:** Low  
**Type:** bug  
**Status:** resolved  
**Estimated Effort:** S  
**Blocked by:** 12  
**Audit Finding Reference:** CODE-04  

---

## Target Files

- [src/lib/notify-email.functions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/notify-email.functions.ts)
- [src/lib/notify.server.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/notify.server.ts)

---

## Problem Statement & Root Cause

Outbound Zoho Cliq webhook failures are caught with `console.error` and ignored without leaving an audit trail, preventing webhook failure monitoring in the System Health dashboard.

---

## Acceptance Criteria

- [x] In `notify.server.ts` and `notify-email.functions.ts`, record caught webhook failures to `audit_logs` with action `'zoho_cliq_webhook_failed'`.
- [x] Sanitize metadata to exclude PII or employee names.
- [x] `bun test tests/unit/notify-debounce.test.ts` passes.

---

## Implementation Guidance

- Add audit log insertion in the `catch` block of `sendZohoCliqNotification`.
- Run notification unit test.

---

## Verification Command

```bash
bun test tests/unit/notify-debounce.test.ts
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-lint
- **Date Completed:** 2026-11-24
- **Key Changes Made:** 
  - In `src/lib/notify.server.ts`, updated `sendZohoCliqEvent` and `sendZohoCliqNotification` to record outbound webhook failures to `audit_logs` with action `'zoho_cliq_webhook_failed'`, sanitizing metadata to exclude PII, employee names, or webhook URLs.
  - In `src/lib/notify-email.functions.ts`, recorded caught announcement webhook failures to `audit_logs` with action `'zoho_cliq_webhook_failed'`.
  - Added unit test in `tests/unit/notify-debounce.test.ts` asserting outbound Zoho Cliq webhook errors write to `audit_logs` with sanitized metadata.
- **Verification Output:** `bun test tests/unit/notify-debounce.test.ts` passed (4 pass, 0 fail).
