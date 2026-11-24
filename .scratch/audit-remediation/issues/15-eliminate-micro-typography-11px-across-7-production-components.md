# Ticket 15: Eliminate Micro-Typography (<11px) Across 7 Production Components

**Phase:** Phase 2: Code Quality & Dead Code Pruning  
**Priority:** Medium  
**Type:** bug  
**Status:** resolved  
**Estimated Effort:** S  
**Blocked by:** 01  
**Audit Finding Reference:** A11Y-05  

---

## Target Files

- [src/components/home/AlumniVault.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/home/AlumniVault.tsx)
- [src/components/LeaveBalanceSummary.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/LeaveBalanceSummary.tsx)
- [src/features/attendance/AttendanceCalendar.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/attendance/AttendanceCalendar.tsx)
- [src/features/payroll/components/PayslipTable.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/payroll/components/PayslipTable.tsx)
- [src/features/tax/components/DeclarationForm.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/tax/components/DeclarationForm.tsx)
- [tests/unit/wp7-wp8-remediation.test.ts](file:///C:/Users/HP/Projects/daily-check-in/tests/unit/wp7-wp8-remediation.test.ts)

---

## Problem Statement & Root Cause

7 production components use micro-typography classes (`text-[9px]`, `text-[10px]`), violating readability requirements and failing automated test assertions in `wp7-wp8-remediation.test.ts`.

---

## Acceptance Criteria

- [x] Replace all `text-[9px]` and `text-[10px]` with standard `text-xs` (12px) or `text-[11px]` minimum across all 7 affected files.
- [x] `bun test tests/unit/wp7-wp8-remediation.test.ts` passes with 0 offenders.

---

## Implementation Guidance

- Search for `text-\[[0-9]px\]` and `text-\[10px\]` across `src/`.
- Replace occurrences with `text-xs` or `text-[11px]`.
- Run `bun test tests/unit/wp7-wp8-remediation.test.ts`.

---

## Verification Command

```bash
bun test tests/unit/wp7-wp8-remediation.test.ts
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-cron-cockpit
- **Date Completed:** 2026-11-24
- **Key Changes Made:** Replaced all micro-typography classes (`text-[9px]` and `text-[10px]`) in `AlumniVault.tsx`, `LeaveBalanceSummary.tsx`, `AttendanceCalendar.tsx`, `PayslipTable.tsx`, and `DeclarationForm.tsx` with standard `text-xs` or `text-[11px]`. Configured 20s test timeout in `tests/unit/wp7-wp8-remediation.test.ts` for full directory walk on Windows.
- **Verification Output:** `bun test tests/unit/wp7-wp8-remediation.test.ts` passed (16 pass, 0 fail across 1 file). 
