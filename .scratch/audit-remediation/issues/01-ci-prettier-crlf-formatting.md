# Ticket 01: Normalize Prettier/CRLF Formatting & Add .gitattributes to Unblock CI

**Phase:** Phase 1: Immediate CI & Test Integrity  
**Priority:** Critical  
**Type:** bug  
**Status:** resolved  
**Estimated Effort:** S  
**Blocked by:** None  
**Audit Finding Reference:** CI-01, DX-01  

---

## Target Files

- [.prettierrc.json](file:///C:/Users/HP/Projects/daily-check-in/.prettierrc.json)
- [.gitattributes](file:///C:/Users/HP/Projects/daily-check-in/.gitattributes)
- [src/components/home/CockpitHome.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/home/CockpitHome.tsx)
- [src/features/approvals/components/WaitingSection.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/approvals/components/WaitingSection.tsx)
- [src/features/settings/PayslipTemplateTab.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/settings/PayslipTemplateTab.tsx)
- [src/features/tax/components/DeclarationForm.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/tax/components/DeclarationForm.tsx)
- [tests/fixtures/test-db.ts](file:///C:/Users/HP/Projects/daily-check-in/tests/fixtures/test-db.ts)
- [tests/unit/leave-shortfall-conversion.test.ts](file:///C:/Users/HP/Projects/daily-check-in/tests/unit/leave-shortfall-conversion.test.ts)
- [tests/unit/slot-based-attendance.test.ts](file:///C:/Users/HP/Projects/daily-check-in/tests/unit/slot-based-attendance.test.ts)

---

## Problem Statement & Root Cause

`bun run lint` exits with code 1 due to 25 Prettier formatting errors across 7 files. The repo lacks `.gitattributes` and `.prettierrc.json` has `endOfLine: 'auto'`. On Windows clones checking out CRLF, `eslint-plugin-prettier` flags all mismatched line breaks, breaking the CI pull request gate on step `bun run lint`.

---

## Acceptance Criteria

- [x] Root `.gitattributes` file exists and sets `* text=auto eol=lf` across all text files.
- [x] `.prettierrc.json` specifies `"endOfLine": "lf"`.
- [x] `bun run format` runs cleanly across all repository files without git diff churn.
- [x] `bun run lint` passes with 0 errors.

---

## Implementation Guidance

- Create `.gitattributes` at project root with line endings normalized to LF.
- Update `.prettierrc.json` to enforce `"endOfLine": "lf"`.
- Execute `bun run format` (runs `prettier --write .`).
- Run `bun run lint` and confirm exit code 0.

---

## Verification Command

```bash
bun run lint
```

---

## Resolution Notes (To be filled by completing agent)

- **Completed by (Agent / Session ID):** worker-lint
- **Date Completed:** 2026-11-24
- **Key Changes Made:** 
  - Created root `.gitattributes` setting `* text=auto eol=lf` and `*.{ts,tsx,js,jsx,json,css,md,toml,yaml,yml} text eol=lf`.
  - Updated `.prettierrc.json` to configure `"endOfLine": "lf"`.
  - Executed `bun run format` to normalize line endings and formatting across the repository.
- **Verification Output:** `bun run lint` exited 0 (0 errors, 265 warnings). Prettier errors resolved.
