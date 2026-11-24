# Ticket 09: Integrate Tests & Budget Verification into GitHub Actions CI

**Phase:** Phase 1: Immediate CI & Test Integrity  
**Priority:** High  
**Type:** task  
**Status:** resolved  
**Estimated Effort:** S  
**Blocked by:** 01, 02, 03, 04, 05, 06, 07  
**Audit Finding Reference:** CI-02  

---

## Target Files

- [.github/workflows/ci.yml](file:///C:/Users/HP/Projects/daily-check-in/.github/workflows/ci.yml)

---

## Problem Statement & Root Cause

`ci.yml` runs only `lint`, `typecheck`, and `build`. All unit tests (`test:unit`), test typing checks (`typecheck:tests`), and asset budgets (`test:budgets`) are missing from pull request verification.

---

## Acceptance Criteria

- [x] Add step `run: bun run typecheck:tests` after `typecheck`.
- [x] Add step `run: bun test tests/unit` before `build`.
- [x] Add step `run: bun run test:budgets` after `build`.
- [x] Ensure pipeline fails fast on any test regression.

---

## Implementation Guidance

- Edit `.github/workflows/ci.yml` to include the three new test and verification steps.
- Confirm steps use the pinned Bun 1.3.8 toolchain.

---

## Verification Command

```bash
git diff .github/workflows/ci.yml
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-lint
- **Date Completed:** 2026-11-24
- **Key Changes Made:** Added `bun run typecheck:tests` step after typecheck, `bun test tests/unit` step before build, and `bun run test:budgets` step after build in `.github/workflows/ci.yml`.
- **Verification Output:** `git diff .github/workflows/ci.yml` confirmed all three verification steps are properly integrated using pinned Bun 1.3.8 toolchain.
