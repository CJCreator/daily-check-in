# Agent Task Assignments

Generated from the task registry. One specification per remediation task, grouped by primary agent. Every task is traceable to audit finding IDs in `docs/repository-audit/MASTER_FINDINGS.csv`. Owned files may be modified; restricted files are read-only for that task. All tasks are planning artefacts: nothing here has been executed.

## Summary by agent

| Agent | Tasks | Effort (days) | Batches |
|---|---|---|---|
| orchestrator | 1 | 0.5 | 0 |
| security-remediation | 6 | 8.5 | 1, 2, 3, 4 |
| backend-remediation | 16 | 33 | 0, 1, 2, 3, 4, 5 |
| frontend-remediation | 12 | 23 | 0, 1, 2, 3, 4, 5 |
| database-integrity | 17 | 27.25 | 0, 1, 2, 3, 4 |
| testing-qa | 7 | 18 | 2, 3, 5, 6 |
| performance-optimization | 3 | 3 | 2, 4, 5 |
| devops-infrastructure | 9 | 11 | 0, 1, 2, 4, 5 |
| documentation-devex | 3 | 9 | 2, 5 |
| architecture-debt | 8 | 20 | 0, 3, 5 |

## Agent: orchestrator

### REM-001 — Owner decision pack (authority split, late approvals, ledger, backup primary, encashment, FY tax, ESI, gratuity, negative balances, alumni, vendored skills)

```yaml
task_id: REM-001
title: Owner decision pack (authority split, late approvals, ledger, backup primary, encashment, FY tax, ESI, gratuity, negative balances, alumni, vendored skills)
priority: P1
finding_ids:
  - SRV-05
  - SRV-08
  - SRV-09
  - SRV-10
  - DB-27
  - DB-28
  - HYG-02
disposition: Investigate
agent: orchestrator
reviewer: orchestrator
execution_batch: 0
wave: a
estimated_effort_days: 0.5
risk: L
approval_required: "Y: every item is a human decision"
objective: >
  Owner decision pack (authority split, late approvals, ledger, backup primary, encashment, FY tax, ESI, gratuity, negative balances, alumni, vendored skills).
context:
  - Findings: SRV-05, SRV-08, SRV-09, SRV-10, DB-27, DB-28, HYG-02 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
  - Note: Human-only task; no code.
owned_files:
  - docs/remediation-plan/HUMAN_APPROVALS_REQUIRED.md
restricted_files:
  - (none beyond the global rule: touch nothing outside owned_files)
dependencies:
  - (none)
acceptance_criteria:
  - Each decision recorded with owner, date and chosen option
  - Dependent tasks unblocked or re-dispositioned
validation:
  - Review of HUMAN_APPROVALS_REQUIRED.md
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

## Agent: security-remediation

### REM-014 — Harden seed-company.ts: ALLOW_SEED guard and local-host allow-list, random password printed once, never read LOVABLE_DB_MIGRATION_URL; remove password from docs

```yaml
task_id: REM-014
title: Harden seed-company.ts: ALLOW_SEED guard and local-host allow-list, random password printed once, never read LOVABLE_DB_MIGRATION_URL; remove password from docs
priority: P1
finding_ids:
  - DB-03
  - DOC-09
disposition: Fix
agent: security-remediation
reviewer: devops-infrastructure
execution_batch: 1
wave: a
estimated_effort_days: 1
risk: L
approval_required: "N"
objective: >
  Harden seed-company.ts: ALLOW_SEED guard and local-host allow-list, random password printed once, never read LOVABLE_DB_MIGRATION_URL; remove password from docs.
context:
  - Findings: DB-03, DOC-09 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - scripts/seed-company.ts
  - docs/SEEDED-ONBOARDING-GUIDE.md
  - tests/unit/seed-company.test.ts
restricted_files:
  - drizzle/seed.sql
dependencies:
  - (none)
acceptance_criteria:
  - Seed exits non-zero against a non-local URL without ALLOW_SEED
  - No default password constant; docs contain none
  - seed-company.test.ts covers the guard
validation:
  - bun test tests/unit/seed-company.test.ts
  - grep for the old constant returns nothing
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-015 — Fix grant-admin.ts break-glass: additive admin + hr_admin grant, pagination, audit row, respect offboarding lifecycle; update ADR-0005 and runbook

```yaml
task_id: REM-015
title: Fix grant-admin.ts break-glass: additive admin + hr_admin grant, pagination, audit row, respect offboarding lifecycle; update ADR-0005 and runbook
priority: P1
finding_ids:
  - DB-05
disposition: Fix
agent: security-remediation
reviewer: database-integrity
execution_batch: 1
wave: a
estimated_effort_days: 1
risk: L
approval_required: "N"
objective: >
  Fix grant-admin.ts break-glass: additive admin + hr_admin grant, pagination, audit row, respect offboarding lifecycle; update ADR-0005 and runbook.
context:
  - Findings: DB-05 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - scripts/grant-admin.ts
  - docs/runbooks/admin-recovery.md
  - docs/adr/0005-admin-recovery-and-zero-admin-guardrails.md
  - tests/unit/grant-admin.test.ts
restricted_files:
  - drizzle/**
dependencies:
  - (none)
acceptance_criteria:
  - Existing roles preserved; admin and hr_admin added with on-conflict-do-nothing
  - Audit row written
  - Users in non-active offboarding states are not reactivated
  - All auth users paginated
validation:
  - New unit test with a fake client
  - Manual run against local stack
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-017 — Replace client-side xlsx parsing of HR uploads with bounded server-side parsing on a maintained library

```yaml
task_id: REM-017
title: Replace client-side xlsx parsing of HR uploads with bounded server-side parsing on a maintained library
priority: P1
finding_ids:
  - DEP-01
  - FE-54
disposition: Fix
agent: security-remediation
reviewer: backend-remediation
execution_batch: 1
wave: a
estimated_effort_days: 2
risk: M
approval_required: "Y: dependency change"
objective: >
  Replace client-side xlsx parsing of HR uploads with bounded server-side parsing on a maintained library.
context:
  - Findings: DEP-01, FE-54 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/bulk-upload.ts
  - src/lib/bulk-upload.server.ts
  - src/components/BulkUploadFlow.tsx
  - src/routes/_authenticated/holidays.tsx
  - src/lib/holidays-import.ts
  - package.json
  - bun.lock
  - tests/unit/holidays-import.test.ts
  - tests/unit/bulk-upload.test.ts
restricted_files:
  - src/features/payroll/helpers.ts
  - src/features/reports/exports.ts
dependencies:
  - REM-023
acceptance_criteria:
  - bun audit reports no advisory for the parser in use
  - Files over the size/row cap are rejected before parsing
  - Bulk upload and holiday import e2e/unit tests pass with the same fixtures
validation:
  - bun audit
  - bun test tests/unit/bulk-upload.test.ts tests/unit/holidays-import.test.ts
  - e2e spec 02
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-069 — Sanitise invite redirectTo in sendNotificationEmails; document and test the three ungated config reads

```yaml
task_id: REM-069
title: Sanitise invite redirectTo in sendNotificationEmails; document and test the three ungated config reads
priority: P3
finding_ids:
  - SRV-16
  - SRV-17
disposition: Fix
agent: security-remediation
reviewer: backend-remediation
execution_batch: 2
wave: a
estimated_effort_days: 0.5
risk: L
approval_required: "N"
objective: >
  Sanitise invite redirectTo in sendNotificationEmails; document and test the three ungated config reads.
context:
  - Findings: SRV-16, SRV-17 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/notify-email.functions.ts
  - src/lib/week-off.functions.ts
  - src/lib/holidays.functions.ts
  - tests/unit/notify-deep-links.test.ts
restricted_files:
  - (none beyond the global rule: touch nothing outside owned_files)
dependencies:
  - REM-003
acceptance_criteria:
  - redirectTo passes through sanitizeRedirectUrl
  - Comment and test pin the ungated reads as intentional and non-sensitive
validation:
  - bun test tests/unit/notify-*.test.ts
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-043 — Authority consolidation in TypeScript: replace holdsAtLeast/roleGrantsAtLeast/has_role/user_roles.role checks with requirePermission/requireOrgPermission per REM-006 map

```yaml
task_id: REM-043
title: Authority consolidation in TypeScript: replace holdsAtLeast/roleGrantsAtLeast/has_role/user_roles.role checks with requirePermission/requireOrgPermission per REM-006 map
priority: P1
finding_ids:
  - SRV-13
  - SRV-14
disposition: Refactor
agent: security-remediation
reviewer: architecture-debt
execution_batch: 3
wave: b
estimated_effort_days: 3
risk: M
approval_required: "Y: role behaviour changes (admin)"
objective: >
  Authority consolidation in TypeScript: replace holdsAtLeast/roleGrantsAtLeast/has_role/user_roles.role checks with requirePermission/requireOrgPermission per REM-006 map.
context:
  - Findings: SRV-13, SRV-14 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
  - Note: Edits to employee/fnf/approvals files are delegated to the owning extraction tasks via the REM-006 map.
owned_files:
  - src/lib/attendance-correction.server.ts
  - src/lib/approval-authority.server.ts
  - src/lib/leave-approval.server.ts
  - src/lib/onboarding.server.ts
  - src/lib/bulk-salaries.functions.ts
  - src/lib/notify.server.ts
  - src/lib/permissions.ts
  - tests/unit/permissions-matrix.test.ts
  - tests/unit/no-inline-role-checks.test.ts
restricted_files:
  - src/lib/employee.functions.ts
  - src/lib/fnf.functions.ts
  - src/lib/approvals.functions.ts
dependencies:
  - REM-006
  - REM-046
  - REM-047
  - REM-049
  - REM-050
  - REM-019
acceptance_criteria:
  - No server module imports holdsAtLeast/roleGrantsAtLeast except permissions.ts tests
  - Unscoped hasPermission replaced by hasOrgPermission where the answer means HR
  - no-inline-role-checks test extended to has_role RPC and user_roles.role reads
validation:
  - bun test tests/unit; real-db suites
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-068 — Enforce CSP: move inline theme script to a nonce or external file; mirror security headers in public/_headers

```yaml
task_id: REM-068
title: Enforce CSP: move inline theme script to a nonce or external file; mirror security headers in public/_headers
priority: P2
finding_ids:
  - FE-52
disposition: Fix
agent: security-remediation
reviewer: frontend-remediation
execution_batch: 4
wave: a
estimated_effort_days: 1
risk: M
approval_required: "Y: header enforcement can break Lovable preview embedding"
objective: >
  Enforce CSP: move inline theme script to a nonce or external file; mirror security headers in public/_headers.
context:
  - Findings: FE-52 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
  - Note: Grounded in server.ts TODO (F52/F7) and FE-52.
owned_files:
  - src/server.ts
  - src/routes/__root.tsx
  - public/_headers
  - tests/unit/security.test.ts
restricted_files:
  - (none beyond the global rule: touch nothing outside owned_files)
dependencies:
  - REM-054
acceptance_criteria:
  - Content-Security-Policy enforced without unsafe-inline for scripts
  - Theme flash absent in dark mode
  - Preview iframe still works (frame-ancestors allow-list)
validation:
  - Playwright suite; manual preview check
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

## Agent: backend-remediation

### REM-002 — Investigate statutory and policy hypotheses (FY slabs, basic/HRA annualisation, gratuity 240-day, ESI contribution period, joiner proration)

```yaml
task_id: REM-002
title: Investigate statutory and policy hypotheses (FY slabs, basic/HRA annualisation, gratuity 240-day, ESI contribution period, joiner proration)
priority: P2
finding_ids:
  - SRV-05
  - SRV-06
  - SRV-08
  - SRV-09
  - SRV-10
disposition: Investigate
agent: backend-remediation
reviewer: orchestrator
execution_batch: 0
wave: a
estimated_effort_days: 1
risk: L
approval_required: "N"
objective: >
  Investigate statutory and policy hypotheses (FY slabs, basic/HRA annualisation, gratuity 240-day, ESI contribution period, joiner proration).
context:
  - Findings: SRV-05, SRV-06, SRV-08, SRV-09, SRV-10 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - docs/remediation-plan/investigations/REM-002-statutory-memo.md
restricted_files:
  - src/**
dependencies:
  - (none)
acceptance_criteria:
  - Memo per item: current behaviour with line refs, statutory reference, recommended rule, test vectors
  - Each item marked Fix/Defer/Won't fix for REM-001
validation:
  - Orchestrator review
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-012 — Payroll lock and balance sufficiency in TypeScript skip-level override()

```yaml
task_id: REM-012
title: Payroll lock and balance sufficiency in TypeScript skip-level override()
priority: P1
finding_ids:
  - SRV-12
disposition: Fix
agent: backend-remediation
reviewer: security-remediation
execution_batch: 1
wave: a
estimated_effort_days: 1
risk: L
approval_required: "N"
objective: >
  Payroll lock and balance sufficiency in TypeScript skip-level override().
context:
  - Findings: SRV-12 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/leave-approval.server.ts
  - tests/unit/leave-approval.test.ts
restricted_files:
  - src/lib/approvals.functions.ts
dependencies:
  - REM-001
acceptance_criteria:
  - override() calls assertPayrollOpen and refuses when locked
  - override() refuses when balance would go negative (per REM-001 decision)
  - Unit tests for both refusals
validation:
  - bun test tests/unit/leave-approval.test.ts
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-019 — Fix F&F money defects while extracting fnf.server.ts (waiver flags and TDS override into computation; exit month priced with implicit codes; ?? for notice days; reset prepared_by on re-initiation)

```yaml
task_id: REM-019
title: Fix F&F money defects while extracting fnf.server.ts (waiver flags and TDS override into computation; exit month priced with implicit codes; ?? for notice days; reset prepared_by on re-initiation)
priority: P1
finding_ids:
  - SRV-01
  - SRV-02
  - SRV-03
  - SRV-07
  - SRV-28
disposition: Fix
agent: backend-remediation
reviewer: testing-qa
execution_batch: 1
wave: a
estimated_effort_days: 3
risk: M
approval_required: "N"
objective: >
  Fix F&F money defects while extracting fnf.server.ts (waiver flags and TDS override into computation; exit month priced with implicit codes; ?? for notice days; reset prepared_by on re-initiation).
context:
  - Findings: SRV-01, SRV-02, SRV-03, SRV-07, SRV-28 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/fnf.functions.ts
  - src/lib/fnf.server.ts
  - tests/unit/fnf-finalize-recompute.test.ts
  - tests/integration/real-db-fnf-draft.test.ts
restricted_files:
  - src/lib/payroll.functions.ts
  - src/lib/fnf.ts
  - drizzle/**
dependencies:
  - REM-007
acceptance_criteria:
  - First save with notice_waived=true stores notice_recovery_amount=0
  - settlement_tds override changes net_settlement and finalize compares the full tuple
  - Exit month with unmarked weekends yields payable days equal to payroll's calculation
  - notice_period_days=0 accepted
  - initiateOffboarding re-run clears prepared_by_user_id
validation:
  - bun test tests/unit/fnf*.test.ts
  - real-db-fnf-draft against replay
  - test:coverage fnf.ts stays 100%
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-024 — Deterministic audit CSV timestamp format (explicit pattern) and test fix

```yaml
task_id: REM-024
title: Deterministic audit CSV timestamp format (explicit pattern) and test fix
priority: P2
finding_ids:
  - QA-21
disposition: Fix
agent: backend-remediation
reviewer: testing-qa
execution_batch: 1
wave: a
estimated_effort_days: 0.5
risk: L
approval_required: "N"
objective: >
  Deterministic audit CSV timestamp format (explicit pattern) and test fix.
context:
  - Findings: QA-21 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/audit-log.ts
  - tests/unit/audit-log.test.ts
restricted_files:
  - (none beyond the global rule: touch nothing outside owned_files)
dependencies:
  - (none)
acceptance_criteria:
  - formatIstTimestamp output identical on ICU 73 and 78
  - audit-log.test.ts passes on Bun 1.3.8 and 1.4.x
validation:
  - bun test tests/unit/audit-log.test.ts
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-035 — Error-message boundary helpers: dbError() server helper, toUserMessage() client mapper, lint rule at warning level

```yaml
task_id: REM-035
title: Error-message boundary helpers: dbError() server helper, toUserMessage() client mapper, lint rule at warning level
priority: P2
finding_ids:
  - SRV-33
  - FE-47
disposition: Fix
agent: backend-remediation
reviewer: frontend-remediation
execution_batch: 2
wave: a
estimated_effort_days: 1
risk: L
approval_required: "N"
objective: >
  Error-message boundary helpers: dbError() server helper, toUserMessage() client mapper, lint rule at warning level.
context:
  - Findings: SRV-33, FE-47 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
  - Note: eslint.config.js also touched by REM-030 and REM-051: sequence REM-030 -> REM-035 -> REM-051.
owned_files:
  - src/lib/server-utils.server.ts
  - src/lib/user-message.ts
  - eslint.config.js
  - tests/unit/user-message.test.ts
restricted_files:
  - src/lib/*.functions.ts
  - src/features/**
dependencies:
  - REM-007
  - REM-030
acceptance_criteria:
  - Helpers exist with tests; known Postgres codes mapped
  - ESLint warns on throw new Error(error.message) and bare rethrow of PostgrestError
  - No call sites changed yet (sweeps in REM-046..050 and REM-080)
validation:
  - bun test tests/unit/user-message.test.ts; bun run lint
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-036 — Zoho Cliq webhook timeout and off-critical-path dispatch

```yaml
task_id: REM-036
title: Zoho Cliq webhook timeout and off-critical-path dispatch
priority: P2
finding_ids:
  - SRV-41
disposition: Fix
agent: backend-remediation
reviewer: devops-infrastructure
execution_batch: 2
wave: a
estimated_effort_days: 0.5
risk: L
approval_required: "N"
objective: >
  Zoho Cliq webhook timeout and off-critical-path dispatch.
context:
  - Findings: SRV-41 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/notify.server.ts
  - tests/unit/notify-cliq-privacy.test.ts
restricted_files:
  - (none beyond the global rule: touch nothing outside owned_files)
dependencies:
  - (none)
acceptance_criteria:
  - fetch uses AbortSignal.timeout(3000)
  - A hanging webhook does not delay notify() callers beyond the timeout
validation:
  - bun test tests/unit/notify-*.test.ts
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-042 — Move shift policy save to a server function with permission check and audit

```yaml
task_id: REM-042
title: Move shift policy save to a server function with permission check and audit
priority: P2
finding_ids:
  - FE-07
disposition: Fix
agent: backend-remediation
reviewer: security-remediation
execution_batch: 2
wave: a
estimated_effort_days: 0.5
risk: L
approval_required: "N"
objective: >
  Move shift policy save to a server function with permission check and audit.
context:
  - Findings: FE-07 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/shift.functions.ts
  - src/components/policies/ShiftPolicyPanel.tsx
  - tests/unit/shift.test.ts
restricted_files:
  - drizzle/**
dependencies:
  - (none)
acceptance_criteria:
  - ShiftPolicyPanel calls a server function; no direct supabase.from('work_shift_settings').update remains
  - Audit row written on save
validation:
  - bun test tests/unit/shift.test.ts; grep for direct update returns nothing
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-046 — Extract payroll.server.ts: staged PDF publish committed after RPC, optimistic locking on setPayslipDeduction, surface YTD rebuild failures, shared admin()/dbError()

```yaml
task_id: REM-046
title: Extract payroll.server.ts: staged PDF publish committed after RPC, optimistic locking on setPayslipDeduction, surface YTD rebuild failures, shared admin()/dbError()
priority: P1
finding_ids:
  - SRV-25
  - SRV-27
  - SRV-34
  - SRV-44
  - SRV-36
disposition: Refactor
agent: backend-remediation
reviewer: testing-qa
execution_batch: 3
wave: a
estimated_effort_days: 4
risk: M
approval_required: "N"
objective: >
  Extract payroll.server.ts: staged PDF publish committed after RPC, optimistic locking on setPayslipDeduction, surface YTD rebuild failures, shared admin()/dbError().
context:
  - Findings: SRV-25, SRV-27, SRV-34, SRV-44, SRV-36 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/payroll.functions.ts
  - src/lib/payroll.server.ts
  - tests/integration/real-db-payroll-publish.test.ts
  - tests/unit/payroll-flow-actions.test.ts
restricted_files:
  - src/lib/payroll.ts
  - drizzle/**
dependencies:
  - REM-007
  - REM-035
acceptance_criteria:
  - Failed publish leaves no pdf_url and no new objects
  - setPayslipDeduction uses an updated_at precondition
  - Handlers in payroll.functions.ts are adapters under 40 lines
validation:
  - real-db-payroll-publish; test:coverage
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-047 — Extract approvals.server.ts: bounded batch inputs, dbError adoption, shared admin(); leave submit delegated to SQL (REM-048)

```yaml
task_id: REM-047
title: Extract approvals.server.ts: bounded batch inputs, dbError adoption, shared admin(); leave submit delegated to SQL (REM-048)
priority: P1
finding_ids:
  - SRV-29
  - SRV-21
  - SRV-44
disposition: Refactor
agent: backend-remediation
reviewer: testing-qa
execution_batch: 3
wave: a
estimated_effort_days: 4
risk: M
approval_required: "N"
objective: >
  Extract approvals.server.ts: bounded batch inputs, dbError adoption, shared admin(); leave submit delegated to SQL (REM-048).
context:
  - Findings: SRV-29, SRV-21, SRV-44 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/approvals.functions.ts
  - src/lib/approvals.server.ts
  - tests/integration/real-db-approvals.test.ts
restricted_files:
  - src/lib/leave-approval.server.ts
  - drizzle/**
dependencies:
  - REM-007
  - REM-035
  - REM-048
acceptance_criteria:
  - Batch endpoints cap array size and process in chunks
  - Leave submission calls submit_leave_request RPC; no compensation code remains
  - Handlers are adapters
validation:
  - real-db-approvals; e2e spec 03-05
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-049 — Extract employee.server.ts and bulk-salaries.server.ts: atomic salary revision via SQL (REM-040 migration), optimistic locking on saveEmployee, escapeLike, statutory details paging/masking

```yaml
task_id: REM-049
title: Extract employee.server.ts and bulk-salaries.server.ts: atomic salary revision via SQL (REM-040 migration), optimistic locking on saveEmployee, escapeLike, statutory details paging/masking
priority: P1
finding_ids:
  - SRV-26
  - SRV-27
  - SRV-34
  - SRV-20
  - SRV-18
disposition: Refactor
agent: backend-remediation
reviewer: database-integrity
execution_batch: 3
wave: a
estimated_effort_days: 4
risk: M
approval_required: "Y: migration 0108"
objective: >
  Extract employee.server.ts and bulk-salaries.server.ts: atomic salary revision via SQL (REM-040 migration), optimistic locking on saveEmployee, escapeLike, statutory details paging/masking.
context:
  - Findings: SRV-26, SRV-27, SRV-34, SRV-20, SRV-18 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
  - Note: Migration file authored by BE but reviewed by DB agent; numbering reserved by REM-005.
owned_files:
  - src/lib/employee.functions.ts
  - src/lib/employee.server.ts
  - src/lib/bulk-salaries.functions.ts
  - src/lib/bulk-salaries.server.ts
  - drizzle/migrations/0108_record_salary_revision.sql
  - tests/integration/real-db-salary-revision.test.ts
restricted_files:
  - src/lib/access.functions.ts
  - src/features/employees/**
dependencies:
  - REM-007
  - REM-035
  - REM-005
acceptance_criteria:
  - Both revision paths write a history row atomically
  - saveEmployee refuses stale updated_at
  - Duplicate checks escape LIKE wildcards
  - listStatutoryDetails pages and masks account numbers except last 4
validation:
  - real-db-salary-revision; unit tests
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-050 — Extract reimbursements/access/onboarding server modules with zod validation and dbError adoption

```yaml
task_id: REM-050
title: Extract reimbursements/access/onboarding server modules with zod validation and dbError adoption
priority: P2
finding_ids:
  - SRV-22
  - SRV-20
  - SRV-44
disposition: Refactor
agent: backend-remediation
reviewer: security-remediation
execution_batch: 3
wave: b
estimated_effort_days: 4
risk: M
approval_required: "N"
objective: >
  Extract reimbursements/access/onboarding server modules with zod validation and dbError adoption.
context:
  - Findings: SRV-22, SRV-20, SRV-44 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/reimbursements.functions.ts
  - src/lib/reimbursements.server.ts
  - src/lib/access.functions.ts
  - src/lib/access.server.ts
  - src/lib/onboarding.functions.ts
  - src/lib/onboarding.server.ts
  - src/lib/codes.functions.ts
restricted_files:
  - drizzle/**
dependencies:
  - REM-007
  - REM-035
  - REM-049
acceptance_criteria:
  - All inputs validated by zod with length caps
  - ilike inputs escaped
  - Handlers are adapters
validation:
  - real-db-reimbursements; real-db-role-grants; unit tests
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-059 — FY-keyed income-tax tables with explicit failure for unknown FY; consistent annualisation of basic/HRA

```yaml
task_id: REM-059
title: FY-keyed income-tax tables with explicit failure for unknown FY; consistent annualisation of basic/HRA
priority: P1
finding_ids:
  - SRV-05
  - SRV-06
disposition: Fix
agent: backend-remediation
reviewer: testing-qa
execution_batch: 4
wave: a
estimated_effort_days: 1
risk: M
approval_required: "Y: owner supplies FY2026-27 parameters"
objective: >
  FY-keyed income-tax tables with explicit failure for unknown FY; consistent annualisation of basic/HRA.
context:
  - Findings: SRV-05, SRV-06 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/tax.ts
  - tests/unit/tax.test.ts
  - tests/unit/tax-engine-invariants.test.ts
restricted_files:
  - src/lib/tax.functions.ts
dependencies:
  - REM-002
  - REM-001
acceptance_criteria:
  - Run for FY2026-27 uses its table or produces an attention item
  - Test vectors per FY pass
validation:
  - bun test tests/unit/tax*.test.ts; coverage tax.ts >= 90%
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-063 — Validation hardening: strict zod for saveSalaryRule, remaining batch caps, CSV sanitiser consistency, filter-literal lint helper

```yaml
task_id: REM-063
title: Validation hardening: strict zod for saveSalaryRule, remaining batch caps, CSV sanitiser consistency, filter-literal lint helper
priority: P3
finding_ids:
  - SRV-15
  - SRV-19
  - SRV-23
disposition: Fix
agent: backend-remediation
reviewer: security-remediation
execution_batch: 4
wave: a
estimated_effort_days: 1.5
risk: L
approval_required: "N"
objective: >
  Validation hardening: strict zod for saveSalaryRule, remaining batch caps, CSV sanitiser consistency, filter-literal lint helper.
context:
  - Findings: SRV-15, SRV-19, SRV-23 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/salary-rules.functions.ts
  - src/lib/holidays.functions.ts
  - src/lib/csv.ts
  - src/lib/payroll-reports.ts
  - eslint.config.js
  - tests/unit/salary-rules.test.ts
  - tests/unit/payroll-reports.test.ts
restricted_files:
  - src/lib/approvals.functions.ts
dependencies:
  - REM-050
  - REM-052
acceptance_criteria:
  - Unknown keys rejected by saveSalaryRule
  - bulkImportCompanyHolidays capped
  - Negative numbers survive CSV sanitiser; ECR uses the shared sanitiser
  - Lint flags template literals in .or()/.like()/.filter()
validation:
  - unit tests; bun run lint
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-062 — Idempotency and audit gaps: auto-checkout null guard, DB-backed notification dedup, system actor for service-role audit rows (migration 0110), rename email-sent table semantics

```yaml
task_id: REM-062
title: Idempotency and audit gaps: auto-checkout null guard, DB-backed notification dedup, system actor for service-role audit rows (migration 0110), rename email-sent table semantics
priority: P3
finding_ids:
  - SRV-31
  - SRV-30
  - DB-32
  - SRV-42
disposition: Fix
agent: backend-remediation
reviewer: database-integrity
execution_batch: 4
wave: b
estimated_effort_days: 2
risk: L
approval_required: "Y: migration 0110"
objective: >
  Idempotency and audit gaps: auto-checkout null guard, DB-backed notification dedup, system actor for service-role audit rows (migration 0110), rename email-sent table semantics.
context:
  - Findings: SRV-31, SRV-30, DB-32, SRV-42 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/worktime.server.ts
  - src/lib/notify.server.ts
  - src/lib/notify-email.functions.ts
  - drizzle/migrations/0110_audit_system_actor_and_notification_dedup.sql
  - tests/unit/work-sessions.test.ts
  - tests/unit/notify-debounce.test.ts
restricted_files:
  - src/lib/approvals.functions.ts
dependencies:
  - REM-036
  - REM-005
acceptance_criteria:
  - Overlapping auto-checkout runs close a session once and notify once
  - Service-role money-out actions write audit rows with a system actor
  - Table/function names reflect in-app delivery
validation:
  - unit tests; real-db-audit-immutable
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-071 — Server-side pending counts and bounded request payloads (view/RPC migration 0114) for Home, Team, Approvals and Work Hours

```yaml
task_id: REM-071
title: Server-side pending counts and bounded request payloads (view/RPC migration 0114) for Home, Team, Approvals and Work Hours
priority: P2
finding_ids:
  - FE-18
  - FE-39
disposition: Enhance
agent: backend-remediation
reviewer: performance-optimization
execution_batch: 5
wave: a
estimated_effort_days: 3
risk: M
approval_required: "Y: migration 0114"
objective: >
  Server-side pending counts and bounded request payloads (view/RPC migration 0114) for Home, Team, Approvals and Work Hours.
context:
  - Findings: FE-18, FE-39 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - drizzle/migrations/0114_pending_counts_view.sql
  - src/lib/queries/requests.ts
  - src/components/home/CockpitHome.tsx
  - src/components/home/TeamBlock.tsx
  - src/features/approvals/hooks/useApprovalsData.ts
  - src/features/work-hours/HrWorkHoursDashboard.tsx
  - tests/integration/real-db-read-matrix.test.ts
restricted_files:
  - (none beyond the global rule: touch nothing outside owned_files)
dependencies:
  - REM-053
  - REM-005
acceptance_criteria:
  - Home payload for HR independent of request history size
  - <= 2 requests per screen load for Codes and System Health
validation:
  - network assertions in e2e; real-db-read-matrix for the view
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-080 — Error-message sweep: adopt dbError()/toUserMessage at all remaining sites; promote lint rule to error

```yaml
task_id: REM-080
title: Error-message sweep: adopt dbError()/toUserMessage at all remaining sites; promote lint rule to error
priority: P2
finding_ids:
  - SRV-33
  - FE-47
disposition: Fix
agent: backend-remediation
reviewer: security-remediation
execution_batch: 5
wave: b
estimated_effort_days: 2
risk: L
approval_required: "N"
objective: >
  Error-message sweep: adopt dbError()/toUserMessage at all remaining sites; promote lint rule to error.
context:
  - Findings: SRV-33, FE-47 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/*.functions.ts
  - src/lib/*.server.ts
  - eslint.config.js
restricted_files:
  - src/features/**
dependencies:
  - REM-046
  - REM-047
  - REM-049
  - REM-050
  - REM-066
acceptance_criteria:
  - Zero throw new Error(error.message) or bare PostgrestError rethrow in src/lib
  - Lint rule at error level
validation:
  - bun run lint; unit tests
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

## Agent: frontend-remediation

### REM-004 — Investigate frontend hypotheses (notification panel width, grid viewport measurement, /auth enumeration copy, month input and popup-blocked downloads)

```yaml
task_id: REM-004
title: Investigate frontend hypotheses (notification panel width, grid viewport measurement, /auth enumeration copy, month input and popup-blocked downloads)
priority: P3
finding_ids:
  - FE-36
  - FE-50
  - FE-51
disposition: Investigate
agent: frontend-remediation
reviewer: orchestrator
execution_batch: 0
wave: a
estimated_effort_days: 0.5
risk: L
approval_required: "N"
objective: >
  Investigate frontend hypotheses (notification panel width, grid viewport measurement, /auth enumeration copy, month input and popup-blocked downloads).
context:
  - Findings: FE-36, FE-50, FE-51 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - docs/remediation-plan/investigations/REM-004-fe-memo.md
restricted_files:
  - src/**
dependencies:
  - (none)
acceptance_criteria:
  - Each hypothesis confirmed or dismissed with a reproduction note
  - Confirmed items routed to REM-065/REM-072/REM-066
validation:
  - Orchestrator review
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-020 — Scope leaveBalancesQuery to the current employee and fix consumers

```yaml
task_id: REM-020
title: Scope leaveBalancesQuery to the current employee and fix consumers
priority: P1
finding_ids:
  - FE-10
disposition: Fix
agent: frontend-remediation
reviewer: backend-remediation
execution_batch: 1
wave: a
estimated_effort_days: 0.5
risk: L
approval_required: "N"
objective: >
  Scope leaveBalancesQuery to the current employee and fix consumers.
context:
  - Findings: FE-10 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/data.ts
  - src/lib/leave-balance-summary.ts
  - src/components/leave/LeaveRequestSheet.tsx
  - tests/unit/leave-balance-summary.test.ts
restricted_files:
  - src/components/home/CockpitHome.tsx
  - src/routes/_authenticated/requests.tsx
dependencies:
  - (none)
acceptance_criteria:
  - HR user sees only own balance chips
  - LeaveRequestSheet projected balance uses the viewer's row
  - Unit test with two employees' rows
validation:
  - bun test tests/unit/leave-balance-summary.test.ts
  - e2e spec 03
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-021 — Approvals keyboard shortcuts: ignore modifier chords, require explicit focus, respect open dialogs

```yaml
task_id: REM-021
title: Approvals keyboard shortcuts: ignore modifier chords, require explicit focus, respect open dialogs
priority: P1
finding_ids:
  - FE-25
disposition: Fix
agent: frontend-remediation
reviewer: testing-qa
execution_batch: 1
wave: a
estimated_effort_days: 0.5
risk: L
approval_required: "N"
objective: >
  Approvals keyboard shortcuts: ignore modifier chords, require explicit focus, respect open dialogs.
context:
  - Findings: FE-25 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/features/approvals/hooks/useApprovalsKeyboard.ts
  - src/routes/_authenticated/approvals.tsx
  - tests/unit/approvals-batch-interaction.test.ts
restricted_files:
  - src/features/approvals/hooks/useApprovalsActions.ts
dependencies:
  - (none)
acceptance_criteria:
  - Cmd/Ctrl+A and Ctrl+R are not intercepted
  - No row is armed until the user focuses one
  - Shortcuts inactive while any dialog or sheet is open
validation:
  - bun test tests/unit/approvals-batch-interaction.test.ts
  - a11y keyboard spec
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-022 — Persist deferred approval and withdrawal commits (keepalive flush or pending-commit store); fix exhaustive-deps warnings

```yaml
task_id: REM-022
title: Persist deferred approval and withdrawal commits (keepalive flush or pending-commit store); fix exhaustive-deps warnings
priority: P1
finding_ids:
  - FE-11
disposition: Fix
agent: frontend-remediation
reviewer: backend-remediation
execution_batch: 1
wave: a
estimated_effort_days: 2
risk: M
approval_required: "N"
objective: >
  Persist deferred approval and withdrawal commits (keepalive flush or pending-commit store); fix exhaustive-deps warnings.
context:
  - Findings: FE-11 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/features/approvals/hooks/useApprovalsActions.ts
  - src/routes/_authenticated/requests.tsx
  - tests/unit/approvals-batch-interaction.test.ts
restricted_files:
  - src/features/approvals/hooks/useApprovalsKeyboard.ts
dependencies:
  - REM-021
acceptance_criteria:
  - Approve then close tab within 5 s results in a committed decision
  - Lint reports zero warnings in useApprovalsActions.ts
  - Undo still works within the window
validation:
  - bun run lint
  - e2e spec 03 extended with reload-within-window case
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-033 — Crash-safe month params and daily-screen states (validate month; QueryState on Mark and Home; pending state on punch buttons)

```yaml
task_id: REM-033
title: Crash-safe month params and daily-screen states (validate month; QueryState on Mark and Home; pending state on punch buttons)
priority: P2
finding_ids:
  - FE-08
  - FE-12
  - FE-17
  - FE-46
disposition: Fix
agent: frontend-remediation
reviewer: testing-qa
execution_batch: 2
wave: a
estimated_effort_days: 1.5
risk: L
approval_required: "N"
objective: >
  Crash-safe month params and daily-screen states (validate month; QueryState on Mark and Home; pending state on punch buttons).
context:
  - Findings: FE-08, FE-12, FE-17, FE-46 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/routes/_authenticated/report.tsx
  - src/routes/_authenticated/mark.tsx
  - src/components/home/CockpitHome.tsx
  - src/lib/month.ts
  - src/lib/punch-bounds.ts
  - tests/unit/month.test.ts
restricted_files:
  - src/lib/data.ts
dependencies:
  - REM-020
acceptance_criteria:
  - /report?month=abc and /mark?month=2026-13 fall back to the current month
  - Mark and Home show loading and error states with retry
  - Punch buttons disabled while pending; double-click produces one punch
validation:
  - bun test tests/unit/month.test.ts
  - e2e specs 01 and 07
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-034 — Client data layer fixes in data.ts: surface meQuery errors, fetchAll on seven capped queries, align company-profile query key

```yaml
task_id: REM-034
title: Client data layer fixes in data.ts: surface meQuery errors, fetchAll on seven capped queries, align company-profile query key
priority: P2
finding_ids:
  - FE-15
  - FE-16
  - FE-13
disposition: Fix
agent: frontend-remediation
reviewer: backend-remediation
execution_batch: 2
wave: b
estimated_effort_days: 1
risk: L
approval_required: "N"
objective: >
  Client data layer fixes in data.ts: surface meQuery errors, fetchAll on seven capped queries, align company-profile query key.
context:
  - Findings: FE-15, FE-16, FE-13 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/data.ts
  - src/routes/_authenticated/settings_.organization.tsx
  - src/features/settings/useCompanyLogo.ts
  - tests/unit/query-keys.test.ts
restricted_files:
  - src/lib/queryKeys.ts
dependencies:
  - REM-020
  - REM-033
acceptance_criteria:
  - Transient meQuery failure renders an error state, not 'account not linked'
  - 1,500-row fixture fully returned for each query
  - Organisation save refreshes the header immediately
validation:
  - bun test tests/unit/query-keys.test.ts tests/unit/fetch-all.test.ts
  - e2e spec 08
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-054 — Render AppShell once in the _authenticated layout; routes render content only; unify page titles

```yaml
task_id: REM-054
title: Render AppShell once in the _authenticated layout; routes render content only; unify page titles
priority: P2
finding_ids:
  - FE-35
  - FE-45
disposition: Refactor
agent: frontend-remediation
reviewer: performance-optimization
execution_batch: 3
wave: a
estimated_effort_days: 3
risk: M
approval_required: "N"
objective: >
  Render AppShell once in the _authenticated layout; routes render content only; unify page titles.
context:
  - Findings: FE-35, FE-45 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
  - Note: Touches every route file: must complete before REM-053.
owned_files:
  - src/routes/_authenticated/route.tsx
  - src/routes/_authenticated/*.tsx
  - src/components/AppShell.tsx
restricted_files:
  - src/lib/**
dependencies:
  - REM-033
  - REM-034
acceptance_criteria:
  - No route file imports AppShell
  - Idle timers and listeners mount once per session
  - Consistent document titles
validation:
  - Playwright suite; a11y suite
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-058 — Money forms on react-hook-form + zod: controlled inputs, inputMode decimal, confirm on payroll amounts; sheets as forms with aria-pressed

```yaml
task_id: REM-058
title: Money forms on react-hook-form + zod: controlled inputs, inputMode decimal, confirm on payroll amounts; sheets as forms with aria-pressed
priority: P2
finding_ids:
  - FE-21
  - FE-24
disposition: Enhance
agent: frontend-remediation
reviewer: testing-qa
execution_batch: 4
wave: a
estimated_effort_days: 4
risk: M
approval_required: "N"
objective: >
  Money forms on react-hook-form + zod: controlled inputs, inputMode decimal, confirm on payroll amounts; sheets as forms with aria-pressed.
context:
  - Findings: FE-21, FE-24 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/features/payroll/components/PayslipTable.tsx
  - src/features/salary-rules/RuleFields.tsx
  - src/components/policies/ExitPolicyPanel.tsx
  - src/components/policies/LeaveBalancesPanel.tsx
  - src/features/offboarding/SettlementDialog.tsx
  - src/features/offboarding/ClearanceDialog.tsx
  - src/components/leave/LeaveRequestSheet.tsx
  - src/features/attendance/DayDialog.tsx
restricted_files:
  - src/lib/**
dependencies:
  - REM-053
acceptance_criteria:
  - Clearing a payslip deduction asks for confirmation; 1e3 rejected
  - Enter submits leave sheet; presets expose aria-pressed
  - Labels associated
validation:
  - unit tests; e2e specs 03, 06, 07; a11y suite
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-061 — Navigation completeness: validated return-to after login, notification links highlight items, alumni allow-list from nav, trailing-slash redirects, role rank/hub labels

```yaml
task_id: REM-061
title: Navigation completeness: validated return-to after login, notification links highlight items, alumni allow-list from nav, trailing-slash redirects, role rank/hub labels
priority: P2
finding_ids:
  - FE-02
  - FE-03
  - FE-01
  - FE-05
  - FE-06
disposition: Fix
agent: frontend-remediation
reviewer: security-remediation
execution_batch: 4
wave: a
estimated_effort_days: 2
risk: L
approval_required: "N"
objective: >
  Navigation completeness: validated return-to after login, notification links highlight items, alumni allow-list from nav, trailing-slash redirects, role rank/hub labels.
context:
  - Findings: FE-02, FE-03, FE-01, FE-05, FE-06 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/routes/_authenticated/route.tsx
  - src/routes/auth.tsx
  - src/lib/notifications.ts
  - src/lib/nav.ts
  - src/routes/_authenticated/requests.tsx
  - src/routes/_authenticated/my-payslips.tsx
  - tests/unit/nav.test.ts
  - tests/unit/notification-deep-links.test.ts
restricted_files:
  - src/lib/data.ts
dependencies:
  - REM-054
  - REM-053
acceptance_criteria:
  - Signed-out click on a notification lands on the item after login (allow-listed paths only)
  - /requests?id=x highlights x
  - Alumni nav and guard agree
validation:
  - unit tests; e2e spec 08 and 10
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-065 — Accessibility fixes: button group headers, aria-disabled grid cells, focus traps, th scope, labels, 44 px targets, contrast tokens, responsive overflow

```yaml
task_id: REM-065
title: Accessibility fixes: button group headers, aria-disabled grid cells, focus traps, th scope, labels, 44 px targets, contrast tokens, responsive overflow
priority: P2
finding_ids:
  - FE-26
  - FE-27
  - FE-28
  - FE-29
  - FE-30
  - FE-31
  - FE-32
  - FE-33
  - FE-19
disposition: Fix
agent: frontend-remediation
reviewer: testing-qa
execution_batch: 4
wave: b
estimated_effort_days: 3
risk: M
approval_required: "N"
objective: >
  Accessibility fixes: button group headers, aria-disabled grid cells, focus traps, th scope, labels, 44 px targets, contrast tokens, responsive overflow.
context:
  - Findings: FE-26, FE-27, FE-28, FE-29, FE-30, FE-31, FE-32, FE-33, FE-19 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/features/work-hours/DashboardGroups.tsx
  - src/features/reports/ReportCell.tsx
  - src/features/reports/ReportGrid.tsx
  - src/components/NotificationBell.tsx
  - src/components/AppShell.tsx
  - src/features/employees/TeamsSection.tsx
  - src/features/holidays/HolidayDialogs.tsx
  - src/routes/_authenticated/report.tsx
  - src/features/payroll/components/PayslipTable.tsx
  - src/components/ui/data-table-frame.tsx
  - src/styles.css
  - tests/a11y/accessibility.spec.ts
restricted_files:
  - src/lib/**
dependencies:
  - REM-054
  - REM-058
  - REM-072
  - REM-004
acceptance_criteria:
  - Keyboard-only pass of Report, Work Hours, Notifications, Approvals succeeds
  - axe serious/critical remains zero; new manual checks in the a11y spec
  - Touch targets >= 44 px on grid cells and payslip controls
validation:
  - a11y suite; manual keyboard checklist
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-066 — Copy, dates, terminology and user-facing error sweep: shared en-IN formatters, glossary terms, toUserMessage at all toast sites, context in cross-screen actions, password rules single source, IST on Home

```yaml
task_id: REM-066
title: Copy, dates, terminology and user-facing error sweep: shared en-IN formatters, glossary terms, toUserMessage at all toast sites, context in cross-screen actions, password rules single source, IST on Home
priority: P3
finding_ids:
  - FE-45
  - FE-49
  - FE-47
  - FE-48
  - FE-22
  - FE-23
  - FE-09
  - FE-04
  - FE-44
  - FE-20
  - FE-50
  - FE-51
  - FE-53
disposition: Fix
agent: frontend-remediation
reviewer: documentation-devex
execution_batch: 5
wave: a
estimated_effort_days: 4
risk: M
approval_required: "N"
objective: >
  Copy, dates, terminology and user-facing error sweep: shared en-IN formatters, glossary terms, toUserMessage at all toast sites, context in cross-screen actions, password rules single source, IST on Home.
context:
  - Findings: FE-45, FE-49, FE-47, FE-48, FE-22, FE-23, FE-09, FE-04, FE-44, FE-20, FE-50, FE-51, FE-53 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/format.ts
  - src/lib/command-palette.ts
  - src/components/QueryState.tsx
  - src/features/**
  - src/components/**
  - src/routes/**
  - tests/unit/format.test.ts
restricted_files:
  - src/lib/*.functions.ts
  - src/lib/*.server.ts
dependencies:
  - REM-035
  - REM-065
  - REM-061
  - REM-004
acceptance_criteria:
  - No raw ISO date or raw server error text in the UI
  - One product title; glossary terms used
  - set-password and signup show the enforced rules
validation:
  - unit tests; Playwright suite
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-073 — Employees page loads statutory PII on demand only

```yaml
task_id: REM-073
title: Employees page loads statutory PII on demand only
priority: P2
finding_ids:
  - FE-37
  - FE-46
disposition: Fix
agent: frontend-remediation
reviewer: security-remediation
execution_batch: 5
wave: a
estimated_effort_days: 1
risk: L
approval_required: "N"
objective: >
  Employees page loads statutory PII on demand only.
context:
  - Findings: FE-37, FE-46 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/routes/_authenticated/employees.tsx
  - src/features/employees/EmployeesTable.tsx
  - src/features/employees/EmployeeEditDialog.tsx
  - src/lib/role-grants.ts
restricted_files:
  - src/lib/employee.server.ts
dependencies:
  - REM-049
  - REM-053
acceptance_criteria:
  - No org-wide statutory read on page open; one audited read per opened employee
validation:
  - audit_logs assertion in real-db test; e2e spec 01
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

## Agent: database-integrity

### REM-003 — Investigate database hypotheses (negative balances, alumni has_role, overlap constraint presence, sign-up exploitability vs Auth settings, invite redirect allow-list)

```yaml
task_id: REM-003
title: Investigate database hypotheses (negative balances, alumni has_role, overlap constraint presence, sign-up exploitability vs Auth settings, invite redirect allow-list)
priority: P2
finding_ids:
  - DB-27
  - DB-28
  - DB-26
  - DB-02
  - SRV-16
disposition: Investigate
agent: database-integrity
reviewer: orchestrator
execution_batch: 0
wave: a
estimated_effort_days: 1
risk: L
approval_required: "N"
objective: >
  Investigate database hypotheses (negative balances, alumni has_role, overlap constraint presence, sign-up exploitability vs Auth settings, invite redirect allow-list).
context:
  - Findings: DB-27, DB-28, DB-26, DB-02, SRV-16 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - docs/remediation-plan/investigations/REM-003-db-memo.md
restricted_files:
  - drizzle/**
  - src/**
dependencies:
  - (none)
acceptance_criteria:
  - Replay migrations on a throwaway Postgres and query catalogue for payroll_runs_no_overlap
  - Document Auth settings needed from owner (confirmation, signups)
  - Recommend CHECK/branch for balances
validation:
  - Memo reviewed; probes added to REM-045 if constraint absent
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-005 — Migration ledger and numbering design (0099+ allocation, kit regeneration procedure, markers for 0012-0038, drizzle-kit disposition)

```yaml
task_id: REM-005
title: Migration ledger and numbering design (0099+ allocation, kit regeneration procedure, markers for 0012-0038, drizzle-kit disposition)
priority: P1
finding_ids:
  - DB-10
  - DB-31
  - DB-15
disposition: Investigate
agent: database-integrity
reviewer: orchestrator
execution_batch: 0
wave: a
estimated_effort_days: 1
risk: M
approval_required: "Y: Option A (drop drizzle-kit) vs B (full journal)"
objective: >
  Migration ledger and numbering design (0099+ allocation, kit regeneration procedure, markers for 0012-0038, drizzle-kit disposition).
context:
  - Findings: DB-10, DB-31, DB-15 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - docs/remediation-plan/investigations/REM-005-ledger-design.md
restricted_files:
  - drizzle/**
  - scripts/**
dependencies:
  - REM-001
acceptance_criteria:
  - Numbering table reserving 0099-0110 for planned migrations
  - Procedure: write SQL -> replay test -> regenerate kit -> commit kit
  - Decision on drizzle-kit recorded
validation:
  - Orchestrator review
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-008 — Restore-path design: choose status-deferral vs replica-mode restore; drill plan on a 0098 schema with finalized run, assigned asset, settled F&F

```yaml
task_id: REM-008
title: Restore-path design: choose status-deferral vs replica-mode restore; drill plan on a 0098 schema with finalized run, assigned asset, settled F&F
priority: P0
finding_ids:
  - DB-01
  - DB-16
disposition: Investigate
agent: database-integrity
reviewer: orchestrator
execution_batch: 0
wave: a
estimated_effort_days: 1
risk: M
approval_required: "Y: backup primary (PITR/pg_dump vs JSON path)"
objective: >
  Restore-path design: choose status-deferral vs replica-mode restore; drill plan on a 0098 schema with finalized run, assigned asset, settled F&F.
context:
  - Findings: DB-01, DB-16 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - docs/remediation-plan/investigations/REM-008-restore-design.md
restricted_files:
  - scripts/**
dependencies:
  - (none)
acceptance_criteria:
  - Design chosen with trade-offs
  - Drill checklist and content-hash comparison method defined
validation:
  - Orchestrator review
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-010 — Make restore work on the current schema (status-deferred or replica restore; exclude/rotate cron_secrets; blank app_base_url); re-run DR drill

```yaml
task_id: REM-010
title: Make restore work on the current schema (status-deferred or replica restore; exclude/rotate cron_secrets; blank app_base_url); re-run DR drill
priority: P0
finding_ids:
  - DB-01
  - DB-16
  - OPS-09
disposition: Fix
agent: database-integrity
reviewer: devops-infrastructure
execution_batch: 1
wave: a
estimated_effort_days: 3
risk: M
approval_required: "N (scripts only)"
objective: >
  Make restore work on the current schema (status-deferred or replica restore; exclude/rotate cron_secrets; blank app_base_url); re-run DR drill.
context:
  - Findings: DB-01, DB-16, OPS-09 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - scripts/restore-db.ts
  - scripts/backup-db.ts
  - scripts/dr-drill.ts
  - docs/runbooks/backup-restore.md
  - tests/integration/real-db-backup-coverage.test.ts
restricted_files:
  - drizzle/**
dependencies:
  - REM-008
acceptance_criteria:
  - Drill restores a database with a finalized run, an assigned asset and a settled F&F; content hashes match
  - Restored cron_secrets rotated; app_base_url blank
  - Runbook updated
validation:
  - bun scripts/dr-drill.ts against a 0098 replay
  - real-db-backup-coverage extended with content check
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-011 — Migration 0099: payroll_locked_for() check in transition_request approve/force paths

```yaml
task_id: REM-011
title: Migration 0099: payroll_locked_for() check in transition_request approve/force paths
priority: P1
finding_ids:
  - DB-04
disposition: Fix
agent: database-integrity
reviewer: backend-remediation
execution_batch: 1
wave: a
estimated_effort_days: 1
risk: M
approval_required: "Y: migration; behaviour change for approvers"
objective: >
  Migration 0099: payroll_locked_for() check in transition_request approve/force paths.
context:
  - Findings: DB-04 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - drizzle/migrations/0099_transition_request_payroll_lock.sql
  - tests/integration/real-db-transition-request.test.ts
restricted_files:
  - src/**
dependencies:
  - REM-001
  - REM-005
acceptance_criteria:
  - Approve/force on a request dated inside a finalized or published run raises a clear error
  - Existing transition tests still pass
validation:
  - apply-migrations replay
  - real-db-transition-request new cases
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-013 — Migration 0100: narrow handle_new_user re-linking to pending unlinked employees; unique index on lower(email)

```yaml
task_id: REM-013
title: Migration 0100: narrow handle_new_user re-linking to pending unlinked employees; unique index on lower(email)
priority: P1
finding_ids:
  - DB-02
  - DB-19
disposition: Fix
agent: database-integrity
reviewer: security-remediation
execution_batch: 1
wave: a
estimated_effort_days: 1
risk: M
approval_required: "Y: auth-adjacent trigger change; unique index may need data clean-up"
objective: >
  Migration 0100: narrow handle_new_user re-linking to pending unlinked employees; unique index on lower(email).
context:
  - Findings: DB-02, DB-19 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - drizzle/migrations/0100_signup_link_pending_only.sql
  - tests/integration/real-db-signup-closed.test.ts
restricted_files:
  - src/**
dependencies:
  - REM-003
  - REM-005
acceptance_criteria:
  - Sign-up with an active employee's email leaves employees.user_id unchanged
  - Duplicate emails (case-insensitive) rejected
  - Pending-employee linking still works (e2e spec 01 logic)
validation:
  - apply-migrations replay
  - real-db-signup-closed new cases
  - preflight query for duplicate emails
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-025 — Regenerate the production catch-up kit so the committed file matches the generator

```yaml
task_id: REM-025
title: Regenerate the production catch-up kit so the committed file matches the generator
priority: P2
finding_ids:
  - OPS-17
disposition: Fix
agent: database-integrity
reviewer: devops-infrastructure
execution_batch: 1
wave: a
estimated_effort_days: 0.25
risk: L
approval_required: "N"
objective: >
  Regenerate the production catch-up kit so the committed file matches the generator.
context:
  - Findings: OPS-17 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - scripts/prod-catch-up-0060-0098.sql
  - scripts/prod-preflight.sql
restricted_files:
  - scripts/build-prod-catch-up.ts
  - drizzle/migrations/**
dependencies:
  - (none)
acceptance_criteria:
  - prod-catch-up-script.test.ts passes
  - Only the 0061 hash line changes
validation:
  - bun test tests/unit/prod-catch-up-script.test.ts
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-016 — Migration 0101: one last-admin guard covering admin and hr_admin for all operations

```yaml
task_id: REM-016
title: Migration 0101: one last-admin guard covering admin and hr_admin for all operations
priority: P2
finding_ids:
  - DB-14
disposition: Fix
agent: database-integrity
reviewer: security-remediation
execution_batch: 1
wave: b
estimated_effort_days: 1
risk: M
approval_required: "Y: migration"
objective: >
  Migration 0101: one last-admin guard covering admin and hr_admin for all operations.
context:
  - Findings: DB-14 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - drizzle/migrations/0101_last_admin_guard_unified.sql
  - tests/integration/real-db-role-grants.test.ts
restricted_files:
  - src/**
dependencies:
  - REM-005
  - REM-015
acceptance_criteria:
  - Deleting or deactivating the last active admin or hr_admin is refused regardless of caller role
  - revoke_role_guarded still works
validation:
  - apply-migrations replay
  - real-db-role-grants new cases
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-038 — Migration 0102: F&F DELETE trigger returns OLD; holiday guard filters finalized/published and sets search_path; payslips bucket created

```yaml
task_id: REM-038
title: Migration 0102: F&F DELETE trigger returns OLD; holiday guard filters finalized/published and sets search_path; payslips bucket created
priority: P2
finding_ids:
  - DB-06
  - DB-33
  - DB-25
disposition: Fix
agent: database-integrity
reviewer: backend-remediation
execution_batch: 2
wave: a
estimated_effort_days: 1
risk: L
approval_required: "Y: migration"
objective: >
  Migration 0102: F&F DELETE trigger returns OLD; holiday guard filters finalized/published and sets search_path; payslips bucket created.
context:
  - Findings: DB-06, DB-33, DB-25 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - drizzle/migrations/0102_fnf_delete_holiday_guard_payslips_bucket.sql
  - tests/integration/real-db-fnf-second-person.test.ts
  - tests/integration/real-db-policies.test.ts
  - scripts/verify-production.sql
restricted_files:
  - src/**
dependencies:
  - REM-005
acceptance_criteria:
  - DELETE of a draft settlement removes the row; settled still refused
  - Holiday edit allowed while only a draft run covers the date
  - payslips bucket exists after replay; verify-production probes all three buckets
validation:
  - apply-migrations replay; real-db suites; verify-production.sql
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-041 — Migration 0103: revoke browser writes on server-only tables; drop dead write policies; revoke legacy trigger EXECUTE; scope role_permissions reads; payslip-file helper uses auth.uid(); employees DELETE guard; write-matrix assertion test

```yaml
task_id: REM-041
title: Migration 0103: revoke browser writes on server-only tables; drop dead write policies; revoke legacy trigger EXECUTE; scope role_permissions reads; payslip-file helper uses auth.uid(); employees DELETE guard; write-matrix assertion test
priority: P1
finding_ids:
  - DB-08
  - DB-22
  - DB-21
  - DB-23
  - DB-20
  - DB-18
disposition: Fix
agent: database-integrity
reviewer: security-remediation
execution_batch: 3
wave: a
estimated_effort_days: 2
risk: M
approval_required: "Y: migration; may break an undiscovered direct write"
objective: >
  Migration 0103: revoke browser writes on server-only tables; drop dead write policies; revoke legacy trigger EXECUTE; scope role_permissions reads; payslip-file helper uses auth.uid(); employees DELETE guard; write-matrix assertion test.
context:
  - Findings: DB-08, DB-22, DB-21, DB-23, DB-20, DB-18 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - drizzle/migrations/0103_grant_matrix_as_code.sql
  - tests/integration/real-db-write-matrix.test.ts
  - tests/integration/real-db-read-matrix.test.ts
  - tests/integration/real-db-function-exposure.test.ts
restricted_files:
  - src/**
dependencies:
  - REM-005
  - REM-042
acceptance_criteria:
  - authenticated holds no INSERT/UPDATE/DELETE on any table the browser does not write
  - write-matrix test pins the full grant matrix
  - Browser and real-DB suites green
validation:
  - apply-migrations replay; real-db suites; Playwright suite
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-045 — Execute ledger decision: remove or complete drizzle tooling; markers for 0012-0038; VALIDATE CONSTRAINT migration; verify-production updates (admin count, 10 jobs); duplicate-shape catalogue test

```yaml
task_id: REM-045
title: Execute ledger decision: remove or complete drizzle tooling; markers for 0012-0038; VALIDATE CONSTRAINT migration; verify-production updates (admin count, 10 jobs); duplicate-shape catalogue test
priority: P2
finding_ids:
  - DB-10
  - DB-31
  - DB-15
  - DB-11
  - HYG-08
  - DB-30
  - DB-26
disposition: Fix
agent: database-integrity
reviewer: devops-infrastructure
execution_batch: 3
wave: a
estimated_effort_days: 3
risk: M
approval_required: "Y: migration; tooling removal"
objective: >
  Execute ledger decision: remove or complete drizzle tooling; markers for 0012-0038; VALIDATE CONSTRAINT migration; verify-production updates (admin count, 10 jobs); duplicate-shape catalogue test.
context:
  - Findings: DB-10, DB-31, DB-15, DB-11, HYG-08, DB-30, DB-26 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - drizzle.config.ts
  - drizzle/schema.ts
  - drizzle/migrations/meta/
  - drizzle/migrations/0106_validate_constraints.sql
  - scripts/prod-catch-up/markers.sql
  - scripts/prod-catch-up/checks.sql
  - scripts/verify-production.sql
  - tests/integration/real-db-catalog-invariants.test.ts
  - tests/unit/prod-catch-up-script.test.ts
restricted_files:
  - src/**
dependencies:
  - REM-001
  - REM-005
  - REM-025
acceptance_criteria:
  - drizzle-kit cannot reach production (config removed or credentials removed)
  - NOT VALID constraints validated after a data check
  - Probe confirms payroll_runs_no_overlap exists
  - Catch-up kit regenerated and guard test green
validation:
  - apply-migrations replay; verify-production; kit guard test
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-048 — Migration 0107: submit_leave_request SQL function (requests, events, attendance upserts, notifications in one transaction)

```yaml
task_id: REM-048
title: Migration 0107: submit_leave_request SQL function (requests, events, attendance upserts, notifications in one transaction)
priority: P2
finding_ids:
  - SRV-29
disposition: Fix
agent: database-integrity
reviewer: backend-remediation
execution_batch: 3
wave: a
estimated_effort_days: 2
risk: M
approval_required: "Y: migration"
objective: >
  Migration 0107: submit_leave_request SQL function (requests, events, attendance upserts, notifications in one transaction).
context:
  - Findings: SRV-29 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - drizzle/migrations/0107_submit_leave_request.sql
  - tests/integration/real-db-transition-request.test.ts
restricted_files:
  - src/**
dependencies:
  - REM-005
acceptance_criteria:
  - Partial failure leaves no orphan attendance_entries(applied)
  - Authority and balance checks match the TS path
validation:
  - apply-migrations replay; real-db-transition-request
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-044 — Migrations 0104-0105: storage policies and triggers on has_org_permission(); transition_request authority via can()

```yaml
task_id: REM-044
title: Migrations 0104-0105: storage policies and triggers on has_org_permission(); transition_request authority via can()
priority: P1
finding_ids:
  - DB-13
  - DB-29
disposition: Refactor
agent: database-integrity
reviewer: security-remediation
execution_batch: 3
wave: b
estimated_effort_days: 3
risk: M
approval_required: "Y: migrations; approval authority semantics"
objective: >
  Migrations 0104-0105: storage policies and triggers on has_org_permission(); transition_request authority via can().
context:
  - Findings: DB-13, DB-29 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - drizzle/migrations/0104_storage_policies_on_permissions.sql
  - drizzle/migrations/0105_transition_request_authority_on_can.sql
  - tests/integration/real-db-transition-request.test.ts
  - tests/integration/real-db-employee-documents.test.ts
restricted_files:
  - src/**
dependencies:
  - REM-006
  - REM-011
acceptance_criteria:
  - No policy or trigger references has_role(...,'hr_admin')
  - admin role can manage payslip PDFs and branding per the approved matrix
  - Leave approval authority follows role_permissions
validation:
  - apply-migrations replay; real-db suites; catalogue test forbidding has_role('hr_admin')
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-060 — Encashable leave flag per code (migration 0109) and non-negative per-code encashment in F&F

```yaml
task_id: REM-060
title: Encashable leave flag per code (migration 0109) and non-negative per-code encashment in F&F
priority: P2
finding_ids:
  - SRV-04
disposition: Fix
agent: database-integrity
reviewer: backend-remediation
execution_batch: 4
wave: a
estimated_effort_days: 2
risk: M
approval_required: "Y: migration; policy"
objective: >
  Encashable leave flag per code (migration 0109) and non-negative per-code encashment in F&F.
context:
  - Findings: SRV-04 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - drizzle/migrations/0109_leave_code_encashable.sql
  - src/lib/fnf.server.ts
  - src/components/policies/LeaveRulesPanel.tsx
  - tests/integration/real-db-fnf-draft.test.ts
restricted_files:
  - src/lib/fnf.ts
dependencies:
  - REM-001
  - REM-019
  - REM-005
acceptance_criteria:
  - Only encashable codes summed; each code clamped at zero
  - HR can toggle encashable in Leave rules
validation:
  - real-db-fnf-draft; unit tests
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-070 — Index hot foreign keys (CONCURRENTLY, outside the kit transaction) — migration 0113 plus kit exception

```yaml
task_id: REM-070
title: Index hot foreign keys (CONCURRENTLY, outside the kit transaction) — migration 0113 plus kit exception
priority: P2
finding_ids:
  - DB-12
disposition: Fix
agent: database-integrity
reviewer: performance-optimization
execution_batch: 4
wave: a
estimated_effort_days: 1
risk: L
approval_required: "Y: migration; CONCURRENTLY needs non-transactional apply"
objective: >
  Index hot foreign keys (CONCURRENTLY, outside the kit transaction) — migration 0113 plus kit exception.
context:
  - Findings: DB-12 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - drizzle/migrations/0113_fk_indexes.sql
  - scripts/prod-catch-up/catch-up.tpl.sql
  - tests/integration/real-db-catalog-invariants.test.ts
restricted_files:
  - src/**
dependencies:
  - REM-045
acceptance_criteria:
  - Unindexed FK count <= 10
  - EXPLAIN on people_view_ids() uses the new indexes
validation:
  - catalogue invariant test; EXPLAIN on replay
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-064 — Retention safeguards: advisory lock, archive uniqueness and retention row (migration 0111); second-person purge confirmation

```yaml
task_id: REM-064
title: Retention safeguards: advisory lock, archive uniqueness and retention row (migration 0111); second-person purge confirmation
priority: P3
finding_ids:
  - DB-24
  - SRV-49
disposition: Fix
agent: database-integrity
reviewer: security-remediation
execution_batch: 4
wave: b
estimated_effort_days: 2
risk: M
approval_required: "Y: migration; process change"
objective: >
  Retention safeguards: advisory lock, archive uniqueness and retention row (migration 0111); second-person purge confirmation.
context:
  - Findings: DB-24, SRV-49 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - drizzle/migrations/0111_retention_safeguards.sql
  - src/lib/retention.functions.ts
  - src/lib/retention.server.ts
  - src/features/retention/PurgeDialog.tsx
  - tests/integration/real-db-retention.test.ts
restricted_files:
  - (none beyond the global rule: touch nothing outside owned_files)
dependencies:
  - REM-005
  - REM-050
acceptance_criteria:
  - Concurrent retention runs serialise
  - Archive has UNIQUE(record_type, source_id) and its own retention policy
  - Purge requires a second confirming user
validation:
  - real-db-retention; unit tests
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-067 — Hashed scheduler tokens and host allow-list for trigger_scheduled_route (migration 0112); hash comparison in cron-job.server.ts; exclude tokens from backups

```yaml
task_id: REM-067
title: Hashed scheduler tokens and host allow-list for trigger_scheduled_route (migration 0112); hash comparison in cron-job.server.ts; exclude tokens from backups
priority: P2
finding_ids:
  - DB-07
  - DB-09
disposition: Fix
agent: database-integrity
reviewer: security-remediation
execution_batch: 4
wave: b
estimated_effort_days: 2
risk: M
approval_required: "Y: migration; cron auth change; production token rotation"
objective: >
  Hashed scheduler tokens and host allow-list for trigger_scheduled_route (migration 0112); hash comparison in cron-job.server.ts; exclude tokens from backups.
context:
  - Findings: DB-07, DB-09 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - drizzle/migrations/0112_cron_secret_hashes_and_host_allowlist.sql
  - src/lib/cron-job.server.ts
  - scripts/backup-db.ts
  - tests/unit/cron-job.test.ts
  - tests/integration/real-db-function-exposure.test.ts
restricted_files:
  - (none beyond the global rule: touch nothing outside owned_files)
dependencies:
  - REM-005
  - REM-032
  - REM-010
acceptance_criteria:
  - cron_secrets stores hashes; runCronJob compares hashes
  - trigger_scheduled_route refuses a host outside the allow-list and records it
  - Backups contain no usable token
validation:
  - real-db suites; unit tests; manual rotation runbook
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

## Agent: testing-qa

### REM-027 — Playwright fixture routes /api/public/health; landing a11y spec retargeted to /auth with mocked session

```yaml
task_id: REM-027
title: Playwright fixture routes /api/public/health; landing a11y spec retargeted to /auth with mocked session
priority: P2
finding_ids:
  - QA-19
  - QA-20
disposition: Fix
agent: testing-qa
reviewer: frontend-remediation
execution_batch: 2
wave: a
estimated_effort_days: 0.5
risk: L
approval_required: "N"
objective: >
  Playwright fixture routes /api/public/health; landing a11y spec retargeted to /auth with mocked session.
context:
  - Findings: QA-19, QA-20 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - tests/fixtures/playwright-fixtures.ts
  - tests/a11y/landing.spec.ts
restricted_files:
  - src/**
dependencies:
  - (none)
acceptance_criteria:
  - Browser suite passes with no network to Supabase
  - Landing spec scans the real public surface (/auth)
validation:
  - bunx playwright test tests/a11y tests/e2e --trace off
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-028 — Raise coverage of chain-flow.server.ts, approval.ts and leave-balance.server.ts to the 90% gate

```yaml
task_id: REM-028
title: Raise coverage of chain-flow.server.ts, approval.ts and leave-balance.server.ts to the 90% gate
priority: P1
finding_ids:
  - QA-13
disposition: Fix
agent: testing-qa
reviewer: backend-remediation
execution_batch: 2
wave: a
estimated_effort_days: 2
risk: L
approval_required: "N"
objective: >
  Raise coverage of chain-flow.server.ts, approval.ts and leave-balance.server.ts to the 90% gate.
context:
  - Findings: QA-13 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - tests/unit/approval-chain.test.ts
  - tests/unit/leave-balance.test.ts
  - tests/unit/chain-flow.test.ts
restricted_files:
  - src/**
dependencies:
  - (none)
acceptance_criteria:
  - bun run test:coverage passes
  - No test asserts on source text
validation:
  - bun run test:coverage
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-055 — Test-suite clean-up: delete .mjs copies and test:node, convert node:test to bun:test, replace UI meta-tests, rename batch files, label and prune the simulator, fixed clock helper

```yaml
task_id: REM-055
title: Test-suite clean-up: delete .mjs copies and test:node, convert node:test to bun:test, replace UI meta-tests, rename batch files, label and prune the simulator, fixed clock helper
priority: P2
finding_ids:
  - QA-02
  - QA-03
  - QA-04
  - QA-05
  - QA-06
  - QA-01
  - QA-10
disposition: Refactor
agent: testing-qa
reviewer: architecture-debt
execution_batch: 3
wave: a
estimated_effort_days: 4
risk: M
approval_required: "N"
objective: >
  Test-suite clean-up: delete .mjs copies and test:node, convert node:test to bun:test, replace UI meta-tests, rename batch files, label and prune the simulator, fixed clock helper.
context:
  - Findings: QA-02, QA-03, QA-04, QA-05, QA-06, QA-01, QA-10 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
  - Note: package.json scripts section shared with REM-026/031/051: sequential edits, orchestrator merges.
owned_files:
  - tests/unit/**
  - tests/integration/rls-enforcement.test.ts
  - tests/integration/server-functions.test.ts
  - tests/integration/external-integrations.test.ts
  - tests/fixtures/test-db.ts
  - tests/fixtures/time-control.ts
  - package.json
restricted_files:
  - src/**
dependencies:
  - REM-026
  - REM-051
acceptance_criteria:
  - One runner; no .mjs; no readFileSync-on-src assertions for UI
  - Simulator prints a SIMULATED banner and models only what the three suites need
  - No test depends on wall-clock year
validation:
  - bun run test; CI green
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-056 — Real-DB tests for extracted modules, authz helpers and cron routes

```yaml
task_id: REM-056
title: Real-DB tests for extracted modules, authz helpers and cron routes
priority: P1
finding_ids:
  - QA-14
  - QA-07
  - QA-15
disposition: Fix
agent: testing-qa
reviewer: backend-remediation
execution_batch: 3
wave: c
estimated_effort_days: 4
risk: M
approval_required: "N"
objective: >
  Real-DB tests for extracted modules, authz helpers and cron routes.
context:
  - Findings: QA-14, QA-07, QA-15 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - tests/integration/real-db-*.test.ts
  - tests/unit/authz-server.test.ts
  - tests/unit/cron-routes.test.ts
restricted_files:
  - src/**
dependencies:
  - REM-019
  - REM-046
  - REM-047
  - REM-049
  - REM-050
acceptance_criteria:
  - Every extracted server module has tests for its permission gate and main paths
  - requirePermission/requireOrgPermission/hasPermission/hasOrgPermission tested against real can()
  - Each cron route invoked once in a test with injected dependencies
validation:
  - bun run test:integration with TEST_DATABASE_URL
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-081 — Perf tier honesty: label micro-benchmarks, remove simulated latency claims, label measure-auth-cost as synthetic

```yaml
task_id: REM-081
title: Perf tier honesty: label micro-benchmarks, remove simulated latency claims, label measure-auth-cost as synthetic
priority: P3
finding_ids:
  - QA-11
  - OPS-16
disposition: Fix
agent: testing-qa
reviewer: documentation-devex
execution_batch: 5
wave: a
estimated_effort_days: 0.5
risk: L
approval_required: "N"
objective: >
  Perf tier honesty: label micro-benchmarks, remove simulated latency claims, label measure-auth-cost as synthetic.
context:
  - Findings: QA-11, OPS-16 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - tests/perf/**
  - scripts/measure-auth-cost.ts
  - docs/runbooks/auth-validation-measurement.md
  - tests/README.md
restricted_files:
  - (none beyond the global rule: touch nothing outside owned_files)
dependencies:
  - REM-037
acceptance_criteria:
  - Perf tests describe themselves as pure-function micro-benchmarks
  - No doc claims measured latency without a measurement source
validation:
  - Review
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-078 — Nightly real-backend smoke journey on a disposable Supabase project

```yaml
task_id: REM-078
title: Nightly real-backend smoke journey on a disposable Supabase project
priority: P2
finding_ids:
  - QA-08
disposition: Enhance
agent: testing-qa
reviewer: devops-infrastructure
execution_batch: 5
wave: b
estimated_effort_days: 5
risk: M
approval_required: "Y: disposable project and secrets"
objective: >
  Nightly real-backend smoke journey on a disposable Supabase project.
context:
  - Findings: QA-08 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - .github/workflows/nightly.yml
  - tests/journey/**
  - tests/fixtures/real-backend.ts
restricted_files:
  - src/**
dependencies:
  - REM-026
  - REM-031
  - REM-046
acceptance_criteria:
  - Onboard -> mark -> approve -> create run -> finalize -> publish -> payslip passes nightly
  - Failure alerts the operator channel
validation:
  - Observe nightly runs
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-083 — Final validation: full suites on CI and real DB, verify-production on replay, security re-check of P0/P1 findings, architecture compliance, findings closure

```yaml
task_id: REM-083
title: Final validation: full suites on CI and real DB, verify-production on replay, security re-check of P0/P1 findings, architecture compliance, findings closure
priority: P1
finding_ids:
  - (enabling task, no finding)
disposition: Investigate
agent: testing-qa
reviewer: orchestrator
execution_batch: 6
wave: a
estimated_effort_days: 2
risk: L
approval_required: "Y: final sign-off"
objective: >
  Final validation: full suites on CI and real DB, verify-production on replay, security re-check of P0/P1 findings, architecture compliance, findings closure.
context:
  - Findings: none (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - docs/remediation-plan/CLOSURE_REPORT.md
restricted_files:
  - src/**
  - drizzle/**
dependencies:
  - REM-026
  - REM-056
  - REM-066
  - REM-080
  - REM-079
acceptance_criteria:
  - Every finding in REMEDIATION_TASK_REGISTRY.csv has status COMPLETED, DEFERRED or WONT_FIX with evidence
  - All quality gates green
  - Closure report published
validation:
  - All CI jobs; verify-production.sql; bun audit
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

## Agent: performance-optimization

### REM-029 — Fix budget harness (entry-chunk pattern, remove constant latencies) and reduce QueryState chunk below 150 KB

```yaml
task_id: REM-029
title: Fix budget harness (entry-chunk pattern, remove constant latencies) and reduce QueryState chunk below 150 KB
priority: P2
finding_ids:
  - OPS-12
  - PERF-01
disposition: Fix
agent: performance-optimization
reviewer: frontend-remediation
execution_batch: 2
wave: a
estimated_effort_days: 1.5
risk: L
approval_required: "N"
objective: >
  Fix budget harness (entry-chunk pattern, remove constant latencies) and reduce QueryState chunk below 150 KB.
context:
  - Findings: OPS-12, PERF-01 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
  - Note: data-*.js remains over budget until REM-053; harness may temporarily mark it as known-exception with ticket reference.
owned_files:
  - scripts/check-budgets.ts
  - src/components/QueryState.tsx
restricted_files:
  - src/lib/data.ts
dependencies:
  - (none)
acceptance_criteria:
  - Harness reports a real initial entry size
  - Synthetic latency section removed or measured
  - QueryState-*.js under 150 KB; data-*.js tracked to REM-053
validation:
  - bun run build && bun run test:budgets
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-072 — Report grid rendering: stable callbacks, rAF scroll handling, ResizeObserver viewport

```yaml
task_id: REM-072
title: Report grid rendering: stable callbacks, rAF scroll handling, ResizeObserver viewport
priority: P3
finding_ids:
  - FE-36
disposition: Fix
agent: performance-optimization
reviewer: frontend-remediation
execution_batch: 4
wave: a
estimated_effort_days: 1
risk: L
approval_required: "N"
objective: >
  Report grid rendering: stable callbacks, rAF scroll handling, ResizeObserver viewport.
context:
  - Findings: FE-36 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/features/reports/ReportGrid.tsx
  - tests/unit/virtualized-report-grid.test.ts
restricted_files:
  - src/features/reports/ReportCell.tsx
dependencies:
  - REM-004
acceptance_criteria:
  - Memoised cells do not re-render on scroll
  - Rows rendered correctly before first scroll
validation:
  - unit test; e2e spec 07
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-074 — Approvals freshness and touch prefetch

```yaml
task_id: REM-074
title: Approvals freshness and touch prefetch
priority: P3
finding_ids:
  - FE-41
disposition: Enhance
agent: performance-optimization
reviewer: frontend-remediation
execution_batch: 5
wave: b
estimated_effort_days: 0.5
risk: L
approval_required: "N"
objective: >
  Approvals freshness and touch prefetch.
context:
  - Findings: FE-41 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/features/approvals/hooks/useApprovalsData.ts
  - src/components/AppShell.tsx
  - src/router.tsx
restricted_files:
  - (none beyond the global rule: touch nothing outside owned_files)
dependencies:
  - REM-053
  - REM-054
acceptance_criteria:
  - Approvals queue refetches on focus; bottom bar prefetches on touchstart
validation:
  - Playwright suite
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

## Agent: devops-infrastructure

### REM-009 — Swarm enablement: create .claude/agents/*.md Haiku definitions, remediation branch and worktree conventions, report template

```yaml
task_id: REM-009
title: Swarm enablement: create .claude/agents/*.md Haiku definitions, remediation branch and worktree conventions, report template
priority: P1
finding_ids:
  - (enabling task, no finding)
disposition: Enhance
agent: devops-infrastructure
reviewer: orchestrator
execution_batch: 0
wave: a
estimated_effort_days: 0.5
risk: L
approval_required: "Y: adding .claude/agents to the repo"
objective: >
  Swarm enablement: create .claude/agents/*.md Haiku definitions, remediation branch and worktree conventions, report template.
context:
  - Findings: none (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - .claude/agents/*.md
  - docs/remediation-plan/AGENT_TASK_TEMPLATES.md
restricted_files:
  - src/**
dependencies:
  - (none)
acceptance_criteria:
  - Nine agent definitions with model: haiku and tool allow-lists
  - Branch naming rem/<batch>/<task-id> documented
validation:
  - Dry-run: one agent executes a read-only inventory task
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-023 — Regenerate bun.lock against registry.npmjs.org with identical versions and integrity hashes

```yaml
task_id: REM-023
title: Regenerate bun.lock against registry.npmjs.org with identical versions and integrity hashes
priority: P1
finding_ids:
  - OPS-02
disposition: Fix
agent: devops-infrastructure
reviewer: architecture-debt
execution_batch: 1
wave: a
estimated_effort_days: 0.5
risk: L
approval_required: "Y: lockfile source change (no version change)"
objective: >
  Regenerate bun.lock against registry.npmjs.org with identical versions and integrity hashes.
context:
  - Findings: OPS-02 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - bun.lock
restricted_files:
  - package.json
dependencies:
  - (none)
acceptance_criteria:
  - No pkg.dev URL remains in bun.lock
  - bun install --frozen-lockfile succeeds on a clean runner
  - Integrity hashes unchanged for all 17 packages
validation:
  - bun install --frozen-lockfile in CI
  - diff of integrity fields
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-030 — Configuration and repository hygiene: complete .env.example, untrack .env, remove dangling gitlink, delete unused logo assets, move UX report, fix ignores, normalise .scratch notes

```yaml
task_id: REM-030
title: Configuration and repository hygiene: complete .env.example, untrack .env, remove dangling gitlink, delete unused logo assets, move UX report, fix ignores, normalise .scratch notes
priority: P2
finding_ids:
  - OPS-04
  - DB-17
  - HYG-09
  - HYG-05
  - HYG-01
  - HYG-03
  - OPS-15
  - FE-38
disposition: Fix
agent: devops-infrastructure
reviewer: documentation-devex
execution_batch: 2
wave: a
estimated_effort_days: 0.5
risk: L
approval_required: "Y: deleting tracked files (.env, assets, gitlink)"
objective: >
  Configuration and repository hygiene: complete .env.example, untrack .env, remove dangling gitlink, delete unused logo assets, move UX report, fix ignores, normalise .scratch notes.
context:
  - Findings: OPS-04, DB-17, HYG-09, HYG-05, HYG-01, HYG-03, OPS-15, FE-38 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
  - Note: FE-38 ui primitives handled by REM-057; this task removes only never-imported assets. HYG-02 vendored skills decision from REM-001.
owned_files:
  - .env.example
  - .gitignore
  - .prettierignore
  - eslint.config.js
  - scripts/Redesign audit.txt
  - docs/audits/
  - src/assets/
  - tests/fixtures/auth-fixtures.ts
  - .scratch/Oppurtunities
  - .scratch/Roles and architrcture
restricted_files:
  - src/**/*.tsx
dependencies:
  - (none)
acceptance_criteria:
  - git ls-files shows no .env, no .claude gitlink, no unused logo PNGs
  - Every env var read in code is listed in .env.example
  - git submodule status is clean
  - Format and lint ignore vendored and tracker directories
validation:
  - bun run lint; bun run typecheck; bun run build
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-032 — Scheduled jobs: heartbeat on all nine cron routes with timeout; short-circuit unauthenticated probes; production configuration checklist

```yaml
task_id: REM-032
title: Scheduled jobs: heartbeat on all nine cron routes with timeout; short-circuit unauthenticated probes; production configuration checklist
priority: P1
finding_ids:
  - OPS-07
  - SRV-39
  - SRV-38
disposition: Fix
agent: devops-infrastructure
reviewer: backend-remediation
execution_batch: 2
wave: a
estimated_effort_days: 1
risk: L
approval_required: "Y: production configuration (app_base_url, tokens) is a human step"
objective: >
  Scheduled jobs: heartbeat on all nine cron routes with timeout; short-circuit unauthenticated probes; production configuration checklist.
context:
  - Findings: OPS-07, SRV-39, SRV-38 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/routes/api/public/cron/*.ts
  - src/lib/cron-job.server.ts
  - tests/unit/cron-job.test.ts
  - docs/runbooks/hrms-cutover-2026-10-30.md
restricted_files:
  - drizzle/**
dependencies:
  - (none)
acceptance_criteria:
  - Every cron route sets heartbeat:true; heartbeat fetch awaited with AbortSignal.timeout
  - Requests without a bearer header return 401 without a DB read
  - Runbook step for app_base_url and cron_job_runs verification
validation:
  - bun test tests/unit/cron-job.test.ts
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-026 — Restore CI as three jobs (unit+coverage+budgets; real-postgres replay+access tests+verify SQL with TEST_DATABASE_URL mandatory; browser build+Playwright); .only guard

```yaml
task_id: REM-026
title: Restore CI as three jobs (unit+coverage+budgets; real-postgres replay+access tests+verify SQL with TEST_DATABASE_URL mandatory; browser build+Playwright); .only guard
priority: P1
finding_ids:
  - OPS-01
  - OPS-13
disposition: Fix
agent: devops-infrastructure
reviewer: testing-qa
execution_batch: 2
wave: b
estimated_effort_days: 2
risk: M
approval_required: "Y: workflow file (token needs workflow scope)"
objective: >
  Restore CI as three jobs (unit+coverage+budgets; real-postgres replay+access tests+verify SQL with TEST_DATABASE_URL mandatory; browser build+Playwright); .only guard.
context:
  - Findings: OPS-01, OPS-13 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - .github/workflows/ci.yml
  - package.json
restricted_files:
  - tests/**
  - src/**
dependencies:
  - REM-023
  - REM-024
  - REM-025
  - REM-027
  - REM-028
  - REM-029
acceptance_criteria:
  - All three jobs green on the remediation branch
  - A skipped real-DB suite fails the job
  - Lint rule or script fails on .only
validation:
  - Observe CI runs
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-018 — Dependency upgrades with advisories: zod to a patched version, vite/toolchain within Lovable config constraints

```yaml
task_id: REM-018
title: Dependency upgrades with advisories: zod to a patched version, vite/toolchain within Lovable config constraints
priority: P2
finding_ids:
  - DEP-06
  - DEP-03
disposition: Fix
agent: devops-infrastructure
reviewer: architecture-debt
execution_batch: 4
wave: a
estimated_effort_days: 1
risk: M
approval_required: "Y: dependency upgrades (zod major)"
objective: >
  Dependency upgrades with advisories: zod to a patched version, vite/toolchain within Lovable config constraints.
context:
  - Findings: DEP-06, DEP-03 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - package.json
  - bun.lock
restricted_files:
  - src/**
dependencies:
  - REM-057
acceptance_criteria:
  - bun audit shows no high advisory
  - Validators still pass unit tests
validation:
  - bun audit; bun run test
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-075 — Observability: request-scoped error context, structured server logs with request id, cron-failure alert channel

```yaml
task_id: REM-075
title: Observability: request-scoped error context, structured server logs with request id, cron-failure alert channel
priority: P2
finding_ids:
  - SRV-50
  - OPS-08
disposition: Enhance
agent: devops-infrastructure
reviewer: backend-remediation
execution_batch: 5
wave: a
estimated_effort_days: 3
risk: M
approval_required: "Y: alert channel choice"
objective: >
  Observability: request-scoped error context, structured server logs with request id, cron-failure alert channel.
context:
  - Findings: SRV-50, OPS-08 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/error-capture.ts
  - src/server.ts
  - src/lib/cron-job.server.ts
  - src/lib/notify.server.ts
  - docs/runbooks/observability.md
restricted_files:
  - src/lib/*.functions.ts
dependencies:
  - REM-032
  - REM-068
acceptance_criteria:
  - Every server log line carries a request id
  - A simulated cron failure produces an operator alert
  - 500 page shows the request id
validation:
  - unit tests; manual failure injection on local stack
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-076 — Dependency automation and repo controls: renovate/dependabot, bun audit gate, secret scanning, CODEOWNERS, SECURITY.md, LICENSE, generated-artefact freshness checks, Playwright against preview build

```yaml
task_id: REM-076
title: Dependency automation and repo controls: renovate/dependabot, bun audit gate, secret scanning, CODEOWNERS, SECURITY.md, LICENSE, generated-artefact freshness checks, Playwright against preview build
priority: P2
finding_ids:
  - OPS-10
  - HYG-06
  - QA-16
  - HYG-10
disposition: Enhance
agent: devops-infrastructure
reviewer: architecture-debt
execution_batch: 5
wave: a
estimated_effort_days: 1.5
risk: L
approval_required: "Y: LICENSE choice; dependency bot policy"
objective: >
  Dependency automation and repo controls: renovate/dependabot, bun audit gate, secret scanning, CODEOWNERS, SECURITY.md, LICENSE, generated-artefact freshness checks, Playwright against preview build.
context:
  - Findings: OPS-10, HYG-06, QA-16, HYG-10 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - .github/workflows/ci.yml
  - .github/dependabot.yml
  - CODEOWNERS
  - SECURITY.md
  - LICENSE
  - playwright.config.ts
  - scripts/check-generated.ts
restricted_files:
  - src/**
dependencies:
  - REM-026
  - REM-057
acceptance_criteria:
  - CI fails on high advisories, leaked secrets or stale types.ts/seed.sql/kit
  - Playwright runs against vite preview in CI
  - Conventional-commit guidance documented (history cannot be restored)
validation:
  - Observe CI
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-077 — Scheduled encrypted off-site backups and quarterly drill cadence

```yaml
task_id: REM-077
title: Scheduled encrypted off-site backups and quarterly drill cadence
priority: P1
finding_ids:
  - OPS-09
disposition: Enhance
agent: devops-infrastructure
reviewer: database-integrity
execution_batch: 5
wave: a
estimated_effort_days: 1
risk: M
approval_required: "Y: destination, credentials, schedule (human)"
objective: >
  Scheduled encrypted off-site backups and quarterly drill cadence.
context:
  - Findings: OPS-09 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - docs/runbooks/backup-restore.md
  - scripts/backup-db.ts
restricted_files:
  - (none beyond the global rule: touch nothing outside owned_files)
dependencies:
  - REM-010
  - REM-001
acceptance_criteria:
  - Monthly backup exists off-site and is encrypted
  - Drill report filed after first run
validation:
  - Owner confirmation; drill artefact
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

## Agent: documentation-devex

### REM-031 — Reproducible local stack: compose.yml, db:reset/db:migrate/db:seed scripts, getting-started guide; rewrite README

```yaml
task_id: REM-031
title: Reproducible local stack: compose.yml, db:reset/db:migrate/db:seed scripts, getting-started guide; rewrite README
priority: P1
finding_ids:
  - OPS-05
  - DOC-01
  - DOC-12
disposition: Fix
agent: documentation-devex
reviewer: devops-infrastructure
execution_batch: 2
wave: b
estimated_effort_days: 2
risk: L
approval_required: "N"
objective: >
  Reproducible local stack: compose.yml, db:reset/db:migrate/db:seed scripts, getting-started guide; rewrite README.
context:
  - Findings: OPS-05, DOC-01, DOC-12 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - compose.yml
  - README.md
  - docs/GETTING_STARTED.md
  - package.json
  - scripts/db-reset.ts
  - scripts/db-migrate.ts
restricted_files:
  - drizzle/**
  - src/**
dependencies:
  - REM-023
  - REM-005
  - REM-026
acceptance_criteria:
  - Fresh clone to running app and green real-DB tests following the guide alone
  - README describes the actual product, stack, scripts and Bun version
validation:
  - Dry run by the orchestrator in a clean directory
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-037 — Reconcile tests/README, ci-budgets and AUDIT-LEDGER with the restored CI and harness

```yaml
task_id: REM-037
title: Reconcile tests/README, ci-budgets and AUDIT-LEDGER with the restored CI and harness
priority: P1
finding_ids:
  - DOC-02
  - DOC-03
  - DOC-04
  - DOC-15
disposition: Fix
agent: documentation-devex
reviewer: testing-qa
execution_batch: 2
wave: c
estimated_effort_days: 1
risk: L
approval_required: "N"
objective: >
  Reconcile tests/README, ci-budgets and AUDIT-LEDGER with the restored CI and harness.
context:
  - Findings: DOC-02, DOC-03, DOC-04, DOC-15 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - tests/README.md
  - docs/ci-budgets.md
  - docs/AUDIT-LEDGER.md
restricted_files:
  - (none beyond the global rule: touch nothing outside owned_files)
dependencies:
  - REM-026
  - REM-029
acceptance_criteria:
  - No statement contradicts ci.yml, check-coverage.ts or check-budgets.ts
  - Counts (tests, journeys, thresholds) match the suite
  - Ledger marks this audit as superseding its CI section
validation:
  - Orchestrator cross-read against ci.yml
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-079 — Documentation regeneration: PROJECT-DOCUMENTATION for all screens, ADR hygiene (0001/0029 superseded, D10 recorded, 0013/0028/0005/0006 corrected), runbook reconciliation, spec traceability note, server-function catalogue and ERD, threat model

```yaml
task_id: REM-079
title: Documentation regeneration: PROJECT-DOCUMENTATION for all screens, ADR hygiene (0001/0029 superseded, D10 recorded, 0013/0028/0005/0006 corrected), runbook reconciliation, spec traceability note, server-function catalogue and ERD, threat model
priority: P2
finding_ids:
  - DOC-05
  - DOC-06
  - DOC-07
  - DOC-08
  - DOC-10
  - DOC-11
  - DOC-13
  - DOC-14
  - DOC-17
  - OPS-06
disposition: Fix
agent: documentation-devex
reviewer: architecture-debt
execution_batch: 5
wave: a
estimated_effort_days: 6
risk: L
approval_required: "N"
objective: >
  Documentation regeneration: PROJECT-DOCUMENTATION for all screens, ADR hygiene (0001/0029 superseded, D10 recorded, 0013/0028/0005/0006 corrected), runbook reconciliation, spec traceability note, server-function catalogue and ERD, threat model.
context:
  - Findings: DOC-05, DOC-06, DOC-07, DOC-08, DOC-10, DOC-11, DOC-13, DOC-14, DOC-17, OPS-06 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - docs/PROJECT-DOCUMENTATION.md
  - docs/runbooks/deployment.md
  - docs/adr/**
  - docs/runbooks/**
  - docs/ARCHITECTURE.md
  - docs/SERVER_FUNCTIONS.md
  - docs/ERD.md
  - docs/THREAT_MODEL.md
  - .lovable/plan.md
  - .kiro/specs/daily-check-in-app/tasks.md
restricted_files:
  - src/**
  - drizzle/**
dependencies:
  - REM-044
  - REM-045
  - REM-010
acceptance_criteria:
  - Every authenticated route documented
  - ADR statuses consistent with migrations
  - Each runbook executable against the 0098+ schema
  - Open .lovable findings triaged into .scratch or closed
validation:
  - Orchestrator cross-read with code
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

## Agent: architecture-debt

### REM-006 — Authority model design: inventory every TS and SQL authority check and map it to can()/has_org_permission() with target scope; define admin vs hr_admin capabilities

```yaml
task_id: REM-006
title: Authority model design: inventory every TS and SQL authority check and map it to can()/has_org_permission() with target scope; define admin vs hr_admin capabilities
priority: P1
finding_ids:
  - SRV-13
  - SRV-14
  - DB-13
  - DB-29
disposition: Investigate
agent: architecture-debt
reviewer: orchestrator
execution_batch: 0
wave: a
estimated_effort_days: 1.5
risk: M
approval_required: "Y: admin vs hr_admin capability matrix"
objective: >
  Authority model design: inventory every TS and SQL authority check and map it to can()/has_org_permission() with target scope; define admin vs hr_admin capabilities.
context:
  - Findings: SRV-13, SRV-14, DB-13, DB-29 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - docs/remediation-plan/investigations/REM-006-authority-map.md
restricted_files:
  - src/**
  - drizzle/**
dependencies:
  - REM-001
acceptance_criteria:
  - Table of every holdsAtLeast/roleGrantsAtLeast/has_role/user_roles.role site with replacement
  - Table of SQL objects using has_role('hr_admin') with replacement
  - Permission additions needed (if any) listed for the catalogue
validation:
  - Orchestrator and owner review
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-007 — Testable-handler extraction pattern and shared server utilities design (admin() fail-fast, fetchAll, dbError(), parseInput conventions)

```yaml
task_id: REM-007
title: Testable-handler extraction pattern and shared server utilities design (admin() fail-fast, fetchAll, dbError(), parseInput conventions)
priority: P1
finding_ids:
  - SRV-44
  - SRV-36
  - SRV-33
  - SRV-22
disposition: Investigate
agent: architecture-debt
reviewer: orchestrator
execution_batch: 0
wave: a
estimated_effort_days: 1
risk: L
approval_required: "N"
objective: >
  Testable-handler extraction pattern and shared server utilities design (admin() fail-fast, fetchAll, dbError(), parseInput conventions).
context:
  - Findings: SRV-44, SRV-36, SRV-33, SRV-22 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - docs/remediation-plan/investigations/REM-007-extraction-pattern.md
restricted_files:
  - src/**
dependencies:
  - (none)
acceptance_criteria:
  - Pattern doc with before/after example using one existing small function
  - API of src/lib/server-utils.server.ts (admin, fetchAll, dbError) specified
  - Test recipe using tests/fixtures/real-db.ts
validation:
  - Orchestrator review
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-051 — Server-only boundary lint rule; tsconfig.test.json and typecheck:tests; enable no-unused-vars/no-explicit-any as warnings

```yaml
task_id: REM-051
title: Server-only boundary lint rule; tsconfig.test.json and typecheck:tests; enable no-unused-vars/no-explicit-any as warnings
priority: P2
finding_ids:
  - SRV-45
  - OPS-11
  - FE-42
disposition: Fix
agent: architecture-debt
reviewer: devops-infrastructure
execution_batch: 3
wave: a
estimated_effort_days: 1
risk: L
approval_required: "N"
objective: >
  Server-only boundary lint rule; tsconfig.test.json and typecheck:tests; enable no-unused-vars/no-explicit-any as warnings.
context:
  - Findings: SRV-45, OPS-11, FE-42 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - eslint.config.js
  - tsconfig.test.json
  - tsconfig.json
  - package.json
restricted_files:
  - src/**
  - tests/**
dependencies:
  - REM-030
  - REM-035
acceptance_criteria:
  - Lint fails on a new static *.functions.ts -> *.server.ts import (authz.server allowed)
  - typecheck:tests passes or lists baseline errors to fix in REM-052
  - Warnings counted as a baseline
validation:
  - bun run lint; bun run typecheck:tests
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-053 — Split data.ts by domain under src/lib/queries/ and adopt the queryKeys factory everywhere; ban literal keys by lint

```yaml
task_id: REM-053
title: Split data.ts by domain under src/lib/queries/ and adopt the queryKeys factory everywhere; ban literal keys by lint
priority: P2
finding_ids:
  - FE-14
  - PERF-01
disposition: Refactor
agent: architecture-debt
reviewer: frontend-remediation
execution_batch: 3
wave: b
estimated_effort_days: 4
risk: M
approval_required: "N"
objective: >
  Split data.ts by domain under src/lib/queries/ and adopt the queryKeys factory everywhere; ban literal keys by lint.
context:
  - Findings: FE-14, PERF-01 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
  - Note: Touches every route file: must run after REM-054 and before REM-052.
owned_files:
  - src/lib/data.ts
  - src/lib/queries/**
  - src/lib/queryKeys.ts
  - src/routes/_authenticated/*.tsx
  - src/features/**
  - src/components/**
  - eslint.config.js
restricted_files:
  - src/lib/*.functions.ts
dependencies:
  - REM-034
  - REM-054
acceptance_criteria:
  - No query key literal outside queryKeys.ts
  - data-*.js chunk under 150 KB
  - All screens behave as before (e2e green)
validation:
  - bun run test:budgets; Playwright suite; unit tests
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-084 — Break cross-feature dynamic import cycles: move pure helpers (submitLeaveRequestRangeCore, punch helpers, payslip window) into plain modules

```yaml
task_id: REM-084
title: Break cross-feature dynamic import cycles: move pure helpers (submitLeaveRequestRangeCore, punch helpers, payslip window) into plain modules
priority: P3
finding_ids:
  - SRV-46
disposition: Refactor
agent: architecture-debt
reviewer: backend-remediation
execution_batch: 3
wave: b
estimated_effort_days: 1.5
risk: L
approval_required: "N"
objective: >
  Break cross-feature dynamic import cycles: move pure helpers (submitLeaveRequestRangeCore, punch helpers, payslip window) into plain modules.
context:
  - Findings: SRV-46 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/lib/holidays.functions.ts
  - src/lib/worktime.functions.ts
  - src/lib/tax.functions.ts
  - src/lib/approval.ts
  - src/lib/payroll-run.ts
restricted_files:
  - src/lib/approvals.functions.ts
  - src/lib/payroll.functions.ts
dependencies:
  - REM-046
  - REM-047
acceptance_criteria:
  - No *.functions.ts dynamically imports another *.functions.ts
  - Pure helpers live in plain modules with unit tests
validation:
  - bun run lint; unit tests
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-052 — Unused-import and type-error clean-up sweep after structural changes; promote lint warnings to errors

```yaml
task_id: REM-052
title: Unused-import and type-error clean-up sweep after structural changes; promote lint warnings to errors
priority: P2
finding_ids:
  - FE-42
  - OPS-11
  - FE-43
disposition: Fix
agent: architecture-debt
reviewer: frontend-remediation
execution_batch: 3
wave: c
estimated_effort_days: 2
risk: L
approval_required: "N"
objective: >
  Unused-import and type-error clean-up sweep after structural changes; promote lint warnings to errors.
context:
  - Findings: FE-42, OPS-11, FE-43 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - src/features/**
  - src/components/**
  - src/components/HrWorkHoursDashboard.tsx
  - tests/**
  - scripts/**
  - eslint.config.js
restricted_files:
  - src/lib/**
dependencies:
  - REM-051
  - REM-053
  - REM-054
  - REM-057
acceptance_criteria:
  - Zero unused imports; no-unused-vars and no-explicit-any at error level (with documented exceptions)
  - typecheck:tests clean
validation:
  - bun run lint; bun run typecheck; bun run typecheck:tests
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-057 — Prune dead ui primitives and 23 unused dependencies; document edge pins

```yaml
task_id: REM-057
title: Prune dead ui primitives and 23 unused dependencies; document edge pins
priority: P3
finding_ids:
  - DEP-02
  - DEP-05
  - FE-38
  - DEP-03
disposition: Fix
agent: architecture-debt
reviewer: devops-infrastructure
execution_batch: 3
wave: c
estimated_effort_days: 1
risk: L
approval_required: "Y: dependency removal"
objective: >
  Prune dead ui primitives and 23 unused dependencies; document edge pins.
context:
  - Findings: DEP-02, DEP-05, FE-38, DEP-03 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
owned_files:
  - package.json
  - bun.lock
  - src/components/ui/*.tsx
  - docs/DEPENDENCIES.md
restricted_files:
  - src/features/**
dependencies:
  - REM-053
  - REM-054
  - REM-023
acceptance_criteria:
  - Build, typecheck, tests green after removal
  - bun audit advisory count reduced
  - Pins (vite exact, nitro beta, rolldown override) documented
validation:
  - bun run build; bun run test; bun audit
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```

### REM-082 — Typed database client across server modules; regenerate types.ts in CI

```yaml
task_id: REM-082
title: Typed database client across server modules; regenerate types.ts in CI
priority: P3
finding_ids:
  - SRV-47
disposition: Refactor
agent: architecture-debt
reviewer: backend-remediation
execution_batch: 5
wave: c
estimated_effort_days: 8
risk: M
approval_required: "Y: large refactor scope"
objective: >
  Typed database client across server modules; regenerate types.ts in CI.
context:
  - Findings: SRV-47 (see MASTER_FINDINGS.csv rows and the cited report sections)
  - Repository conventions: AGENTS.md (Lovable sync; never rewrite history), CONTEXT.md glossary, docs/adr/
  - Architecture: docs/repository-audit/ARCHITECTURE_RECOMMENDATIONS.md §3
  - Note: Stretch item; may be deferred to a follow-on plan if effort budget is exceeded.
owned_files:
  - src/lib/*.server.ts
  - src/lib/*.functions.ts
  - src/integrations/supabase/types.ts
  - scripts/check-generated.ts
restricted_files:
  - src/features/**
dependencies:
  - REM-046
  - REM-047
  - REM-049
  - REM-050
  - REM-076
acceptance_criteria:
  - No `any` typed DB client in src/lib
  - CI fails on stale types.ts
validation:
  - bun run typecheck; CI
expected_output:
  - Implementation summary
  - Files changed (must be a subset of owned_files)
  - Tests executed with results
  - Remaining risks and newly discovered issues (recorded separately, linked to finding IDs)
```
