# Ticket 03: Update Cron Route Count Assertion in cron-job.test.ts

**Phase:** Phase 1: Immediate CI & Test Integrity  
**Priority:** High  
**Type:** bug  
**Status:** resolved  
**Estimated Effort:** S  
**Blocked by:** None  
**Audit Finding Reference:** TEST-02  

---

## Target Files

- [tests/unit/cron-job.test.ts](file:///C:/Users/HP/Projects/daily-check-in/tests/unit/cron-job.test.ts)
- [src/routes/api/public/cron/work-sessions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/routes/api/public/cron/work-sessions.ts)

---

## Problem Statement & Root Cause

`tests/unit/cron-job.test.ts:433` asserts `assert.equal(files.length, 9)`. A 10th cron route (`work-sessions.ts`) was added to `src/routes/api/public/cron/`, causing `AssertionError: 10 !== 9`.

---

## Acceptance Criteria

- [x] In `tests/unit/cron-job.test.ts:433`, update assertion to expect 10 files.
- [x] Confirm `work-sessions.ts` properly registers heartbeat telemetry.
- [x] `bun test tests/unit/cron-job.test.ts` passes all 11 tests.

---

## Implementation Guidance

- Edit line 433 in `tests/unit/cron-job.test.ts` to assert 10 files.
- Run `bun test tests/unit/cron-job.test.ts`.

---

## Verification Command

```bash
bun test tests/unit/cron-job.test.ts
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-cron-cockpit
- **Date Completed:** 2026-11-24
- **Key Changes Made:** Updated assertion in `tests/unit/cron-job.test.ts` from 9 to 10 files and updated test title to "all ten cron routes opt into the heartbeat". Verified that `work-sessions.ts` registers heartbeat telemetry (`heartbeat: true`).
- **Verification Output:** `bun test tests/unit/cron-job.test.ts` passed (11 pass, 0 fail). 
