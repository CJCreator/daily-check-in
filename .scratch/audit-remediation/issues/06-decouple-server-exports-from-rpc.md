# Ticket 06: Decouple Pure Server Function Re-exports from *.functions.ts

**Phase:** Phase 1: Immediate CI & Test Integrity  
**Priority:** High  
**Type:** bug  
**Status:** resolved  
**Estimated Effort:** S  
**Blocked by:** None  
**Audit Finding Reference:** ARCH-02, TEST-05  

---

## Target Files

- [src/lib/fnf.functions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/fnf.functions.ts)
- [src/lib/payroll.functions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/payroll.functions.ts)
- [tests/integration/finalize-server-contract.test.ts](file:///C:/Users/HP/Projects/daily-check-in/tests/integration/finalize-server-contract.test.ts)
- [tests/unit/rolling-compoff-token-validity.test.ts](file:///C:/Users/HP/Projects/daily-check-in/tests/unit/rolling-compoff-token-validity.test.ts)

---

## Problem Statement & Root Cause

`src/lib/fnf.functions.ts:25` re-exports `finalizeAndSettleFnfCore`, `calculateFnfDraftCore`, and `DRAFT_FIGURES`. `payroll.functions.ts:7` re-exports `isOwnerPayslipWindowOpen`. Re-exporting pure server helpers from client RPC modules violates architectural boundaries and fails `finalize-server-contract.test.ts`.

---

## Acceptance Criteria

- [x] Delete `export { calculateFnfDraftCore, DRAFT_FIGURES, finalizeAndSettleFnfCore }` from `src/lib/fnf.functions.ts`.
- [x] Delete `export { isOwnerPayslipWindowOpen }` from `src/lib/payroll.functions.ts`.
- [x] Update callers and tests to import directly from `@/lib/fnf.server` and `@/lib/payroll.server`.
- [x] `bun test tests/integration/finalize-server-contract.test.ts` passes.

---

## Implementation Guidance

- Remove the re-export statements from `fnf.functions.ts` and `payroll.functions.ts`.
- Update `tests/unit/rolling-compoff-token-validity.test.ts` to import `calculateFnfDraftCore` from `@/lib/fnf.server`.
- Update `src/lib/tax.functions.ts` to import `isOwnerPayslipWindowOpen` from `@/lib/payroll.server`.
- Run `bun test tests/integration/finalize-server-contract.test.ts`.

---

## Verification Command

```bash
bun test tests/integration/finalize-server-contract.test.ts
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-contrast-rpc
- **Date Completed:** 2026-11-24
- **Key Changes Made:** Removed pure server re-exports `calculateFnfDraftCore`, `DRAFT_FIGURES`, `finalizeAndSettleFnfCore` from `fnf.functions.ts` and `isOwnerPayslipWindowOpen` from `payroll.functions.ts`. Updated callers and unit tests to import directly from `@/lib/fnf.server` and `@/lib/payroll.server`. Added `tests/integration/finalize-server-contract.test.ts` to assert that server functions modules do not re-export pure server helpers.
- **Verification Output:**
```
bun test v1.3.8 (b64edcb4)
tests\integration\finalize-server-contract.test.ts:
(pass) Ticket 06: Decouple Pure Server Function Re-exports from *.functions.ts > does not re-export pure server helpers from fnf.functions.ts
(pass) Ticket 06: Decouple Pure Server Function Re-exports from *.functions.ts > does not re-export pure server helpers from payroll.functions.ts

 2 pass
 0 fail
 4 expect() calls
Ran 2 tests across 1 file. [1.77s]
```
