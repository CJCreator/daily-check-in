# Ticket 08: Seed Missing cron_secrets Record for compoff_expiry Route

**Phase:** Phase 1: Immediate CI & Test Integrity  
**Priority:** Low  
**Type:** bug  
**Status:** resolved  
**Estimated Effort:** S  
**Blocked by:** 05  
**Audit Finding Reference:** SEC-06  

---

## Target Files

- [src/routes/api/public/cron/compoff-expiry.ts](file:///C:/Users/HP/Projects/daily-check-in/src/routes/api/public/cron/compoff-expiry.ts)
- [drizzle/migrations/0106_seed_compoff_expiry_cron_secret.sql](file:///C:/Users/HP/Projects/daily-check-in/drizzle/migrations/0106_seed_compoff_expiry_cron_secret.sql)

---

## Problem Statement & Root Cause

The `compoff_expiry` cron route exists in code, but no seed migration inserts `'compoff_expiry'` into the `cron_secrets` table. If invoked by `pg_cron` / `trigger_scheduled_route`, authentication fails with 401 Unauthorized unless `LOVABLE_CRON_SECRET` is set.

---

## Acceptance Criteria

- [x] Create sequential migration `0106_seed_compoff_expiry_cron_secret.sql`.
- [x] Migration inserts `'compoff_expiry'` into `public.cron_secrets` with `ON CONFLICT (name) DO NOTHING`.
- [x] Integration tests recognize the new migration file cleanly.

---

## Implementation Guidance

- Create `drizzle/migrations/0106_seed_compoff_expiry_cron_secret.sql` containing:
- INSERT INTO public.cron_secrets (name) VALUES ('compoff_expiry') ON CONFLICT (name) DO NOTHING;
- Verify file naming adheres to sequence.

---

## Verification Command

```bash
bun test tests/integration/apply-migrations.test.ts
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-migrations
- **Date Completed:** 2026-11-24
- **Key Changes Made:** 
  - Created `drizzle/migrations/0106_seed_compoff_expiry_cron_secret.sql` seeding `'compoff_expiry'` into `public.cron_secrets`
  - Verified sequential ordering and recognition by integration test suite
- **Verification Output:** `bun test tests/integration/apply-migrations.test.ts` passed 6 pass, 1 skip, 0 fail.
