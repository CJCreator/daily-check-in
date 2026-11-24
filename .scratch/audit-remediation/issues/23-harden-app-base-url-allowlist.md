# Ticket 23: Enforce Domain & Scheme Allowlist on app_config.app_base_url

**Phase:** Phase 3: Performance, Budgets & Interaction A11y  
**Priority:** Medium  
**Type:** security  
**Status:** resolved  
**Estimated Effort:** S  
**Blocked by:** 05  
**Audit Finding Reference:** SEC-03  

---

## Target Files

- [drizzle/migrations/0059_scheduled_route_failures_visible.sql](file:///C:/Users/HP/Projects/daily-check-in/drizzle/migrations/0059_scheduled_route_failures_visible.sql)
- [drizzle/migrations/0107_harden_app_base_url.sql](file:///C:/Users/HP/Projects/daily-check-in/drizzle/migrations/0107_harden_app_base_url.sql)

---

## Problem Statement & Root Cause

`trigger_scheduled_route` reads `app_base_url` without validation before invoking `net.http_post` with bearer tokens, creating SSRF / token leak risk.

---

## Acceptance Criteria

- [x] Create migration `0107_harden_app_base_url.sql` adding a check constraint or validation trigger.
- [x] Require `app_base_url` to match `^https://` domain or loopback `^http://(localhost|127.0.0.1)`.

---

## Implementation Guidance

- Draft SQL migration with URL format check constraint on `app_config`.
- Apply and verify on test database.

---

## Verification Command

```bash
bun test tests/integration/apply-migrations.test.ts
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-migrations / f3db0d36-2e74-409c-b72d-58143d67f80d
- **Date Completed:** 2026-11-24
- **Key Changes Made:**
  - Renumbered subsequent migrations (0107..0111 -> 0108..0112) to keep contiguous migration numbering.
  - Created `drizzle/migrations/0107_harden_app_base_url.sql` adding `app_config_app_base_url_check` constraint requiring `app_base_url` values to match HTTPS or loopback (`localhost`, `127.0.0.1`) URLs.
  - Re-declared `trigger_scheduled_route` to validate `app_base_url` format and record scheduled route failures on non-allowlisted base URLs prior to invoking `net.http_post`.
- **Verification Output:** `bun test tests/integration/apply-migrations.test.ts` passed (6 pass, 1 skip, 0 fail, 254 expect calls). 
