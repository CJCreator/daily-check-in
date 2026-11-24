# Ticket 04: Align CockpitHome.tsx Query Regex in cockpit-home-own-balances.test.ts

**Phase:** Phase 1: Immediate CI & Test Integrity  
**Priority:** High  
**Type:** bug  
**Status:** resolved  
**Estimated Effort:** S  
**Blocked by:** None  
**Audit Finding Reference:** TEST-03  

---

## Target Files

- [tests/unit/cockpit-home-own-balances.test.ts](file:///C:/Users/HP/Projects/daily-check-in/tests/unit/cockpit-home-own-balances.test.ts)
- [src/components/home/CockpitHome.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/home/CockpitHome.tsx)

---

## Problem Statement & Root Cause

`cockpit-home-own-balances.test.ts` regex expects `CockpitHome.tsx` to match `...ownLeaveBalancesQuery(employeeId)`. The query was restructured or renamed during Cockpit updates, returning null and failing two unit tests.

---

## Acceptance Criteria

- [x] Review `src/components/home/CockpitHome.tsx` to identify how viewer leave balances are retrieved.
- [x] Verify query is strictly viewer-scoped by `employeeId`.
- [x] Update regex matchers in `tests/unit/cockpit-home-own-balances.test.ts` to reflect the active query signature.
- [x] `bun test tests/unit/cockpit-home-own-balances.test.ts` passes.

---

## Implementation Guidance

- Read `src/components/home/CockpitHome.tsx` balance query hook.
- Update `tests/unit/cockpit-home-own-balances.test.ts` regex to match active syntax.
- Run `bun test tests/unit/cockpit-home-own-balances.test.ts`.

---

## Verification Command

```bash
bun test tests/unit/cockpit-home-own-balances.test.ts
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-cron-cockpit
- **Date Completed:** 2026-11-24
- **Key Changes Made:** Removed rigid trailing `\n` requirement in regex `balancesCall` in `tests/unit/cockpit-home-own-balances.test.ts` to support cross-platform line endings. Confirmed `CockpitHome.tsx` uses viewer-scoped `ownLeaveBalancesQuery(employeeId)` gated on `enabled: !!employeeId`.
- **Verification Output:** `bun test tests/unit/cockpit-home-own-balances.test.ts` passed (6 pass, 0 fail). 
