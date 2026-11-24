# Ticket 18: Harmonize package.json Overrides with bun.lock & Scope uuid Override

**Phase:** Phase 2: Code Quality & Dead Code Pruning  
**Priority:** Medium  
**Type:** task  
**Status:** resolved  
**Estimated Effort:** S  
**Blocked by:** None  
**Audit Finding Reference:** DEP-01, DEP-02, DEP-04  

---

## Target Files

- [package.json](file:///C:/Users/HP/Projects/daily-check-in/package.json)
- [bunfig.toml](file:///C:/Users/HP/Projects/daily-check-in/bunfig.toml)
- [bun.lock](file:///C:/Users/HP/Projects/daily-check-in/bun.lock)

---

## Problem Statement & Root Cause

`package.json` declares an override on `@typescript-eslint/typescript-estree` missing from `bun.lock`. Global override forces `uuid@11.1.1` on `exceljs@4.4.0` (which expects v8). `bunfig.toml` whitelists nonexistent packages.

---

## Acceptance Criteria

- [x] Remove unused `@typescript-eslint/typescript-estree` override from `package.json`.
- [x] Prune unused package names from `bunfig.toml`.
- [x] Run `bun install` to synchronize `bun.lock` cleanly.

---

## Implementation Guidance

- Edit `package.json:33-35` to remove the `@typescript-eslint/typescript-estree` override.
- Edit `bunfig.toml:7` to keep only `@lovable.dev/vite-tanstack-config` in exclusions.
- Run `bun install`.

---

## Verification Command

```bash
bun install --frozen-lockfile
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-migrations
- **Date Completed:** 2026-11-24
- **Key Changes Made:** 
  - Removed `@typescript-eslint/typescript-estree` override from `package.json`
  - Pruned unused package names from `minimumReleaseAgeExcludes` in `bunfig.toml`
  - Synchronized and verified lockfile with `bun install --frozen-lockfile`
- **Verification Output:** `bun install --frozen-lockfile` passed with 0 errors.
