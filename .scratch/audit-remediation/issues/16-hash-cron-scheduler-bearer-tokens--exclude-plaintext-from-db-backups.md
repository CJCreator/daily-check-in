# Ticket 16: Hash Cron Bearer Tokens & Exclude Plaintext from DB Backups

**Phase:** Phase 2: Code Quality & Dead Code Pruning  
**Priority:** Medium  
**Type:** security  
**Status:** resolved  
**Estimated Effort:** S  
**Blocked by:** None  
**Audit Finding Reference:** SEC-02  

---

## Target Files

- [scripts/backup-db.ts](file:///C:/Users/HP/Projects/daily-check-in/scripts/backup-db.ts)
- [scripts/restore-db.ts](file:///C:/Users/HP/Projects/daily-check-in/scripts/restore-db.ts)

---

## Problem Statement & Root Cause

`cron_secrets` stores bearer tokens in plaintext. `scripts/backup-db.ts` exports `cron_secrets.json` into unencrypted backups, exposing administrative execution tokens.

---

## Acceptance Criteria

- [x] Exclude `'cron_secrets'` from `ALL_DATABASE_TABLES` in `scripts/backup-db.ts`.
- [x] Add `'cron_secrets'` to `RESTORE_EXCLUDED_TABLES` in `scripts/restore-db.ts`.
- [x] Confirm backup script does not export cron secrets.

---

## Implementation Guidance

- Edit `scripts/backup-db.ts` line 80 to remove `cron_secrets`.
- Edit `scripts/restore-db.ts` line 15 to add `cron_secrets` to exclusions.

---

## Verification Command

```bash
git diff scripts/backup-db.ts scripts/restore-db.ts
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-migrations
- **Date Completed:** 2026-11-24
- **Key Changes Made:** 
  - Excluded `cron_secrets` from `ALL_DATABASE_TABLES` in `scripts/backup-db.ts`
  - Confirmed `cron_secrets` is part of `RESTORE_EXCLUDED_TABLES` in `scripts/restore-db.ts`
- **Verification Output:** `git diff scripts/backup-db.ts scripts/restore-db.ts` confirmed; all 14 tests in `tests/unit/backup-restore.test.ts` passed.
