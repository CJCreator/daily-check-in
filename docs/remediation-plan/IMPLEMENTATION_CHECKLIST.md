# Implementation Checklist

Master tracking list. Status vocabulary: NOT_STARTED, READY, IN_PROGRESS, BLOCKED, REVIEW_REQUIRED, COMPLETED, FAILED, DEFERRED. Update the status column and the finding statuses in REMEDIATION_TASK_REGISTRY.csv together; a task is COMPLETED only when every acceptance criterion is met and the reviewer has signed off.

## Pre-flight

- [ ] Owner has read docs/repository-audit/EXECUTIVE_SUMMARY.md and this plan
- [ ] HUMAN_APPROVALS_REQUIRED.md decisions D1–D14 recorded
- [ ] Remediation integration branch created from main (`rem/integration-0`); no force-push policy confirmed (AGENTS.md)
- [ ] `.claude/agents/*.md` definitions created (REM-009) and dry-run passed
- [ ] Throwaway Postgres available for real-DB tests (compose or container)

## Batch 0 — Investigation & Design

| Status | Task | Agent | Findings | Approval | Reviewer | Evidence (PR / test run) |
|---|---|---|---|---|---|---|
| NOT_STARTED | REM-001 | orchestrator | SRV-05, SRV-08, SRV-09, SRV-10, DB-27, DB-28, HYG-02 | required | orchestrator | |
| NOT_STARTED | REM-002 | backend-remediation | SRV-05, SRV-06, SRV-08, SRV-09, SRV-10 | - | orchestrator | |
| NOT_STARTED | REM-003 | database-integrity | DB-27, DB-28, DB-26, DB-02, SRV-16 | - | orchestrator | |
| NOT_STARTED | REM-004 | frontend-remediation | FE-36, FE-50, FE-51 | - | orchestrator | |
| NOT_STARTED | REM-005 | database-integrity | DB-10, DB-31, DB-15 | required | orchestrator | |
| NOT_STARTED | REM-006 | architecture-debt | SRV-13, SRV-14, DB-13, DB-29 | required | orchestrator | |
| NOT_STARTED | REM-007 | architecture-debt | SRV-44, SRV-36, SRV-33, SRV-22 | - | orchestrator | |
| NOT_STARTED | REM-008 | database-integrity | DB-01, DB-16 | required | orchestrator | |
| NOT_STARTED | REM-009 | devops-infrastructure | - | required | orchestrator | |

- [ ] Checkpoint 0: validation set run, reports reviewed, conflicts resolved, next batch approved

## Batch 1 — Critical Fixes

| Status | Task | Agent | Findings | Approval | Reviewer | Evidence (PR / test run) |
|---|---|---|---|---|---|---|
| NOT_STARTED | REM-010 | database-integrity | DB-01, DB-16, OPS-09 | - | devops-infrastructure | |
| NOT_STARTED | REM-011 | database-integrity | DB-04 | required | backend-remediation | |
| NOT_STARTED | REM-012 | backend-remediation | SRV-12 | - | security-remediation | |
| NOT_STARTED | REM-013 | database-integrity | DB-02, DB-19 | required | security-remediation | |
| NOT_STARTED | REM-014 | security-remediation | DB-03, DOC-09 | - | devops-infrastructure | |
| NOT_STARTED | REM-015 | security-remediation | DB-05 | - | database-integrity | |
| NOT_STARTED | REM-017 | security-remediation | DEP-01, FE-54 | required | backend-remediation | |
| NOT_STARTED | REM-019 | backend-remediation | SRV-01, SRV-02, SRV-03, SRV-07, SRV-28 | - | testing-qa | |
| NOT_STARTED | REM-020 | frontend-remediation | FE-10 | - | backend-remediation | |
| NOT_STARTED | REM-021 | frontend-remediation | FE-25 | - | testing-qa | |
| NOT_STARTED | REM-022 | frontend-remediation | FE-11 | - | backend-remediation | |
| NOT_STARTED | REM-023 | devops-infrastructure | OPS-02 | required | architecture-debt | |
| NOT_STARTED | REM-024 | backend-remediation | QA-21 | - | testing-qa | |
| NOT_STARTED | REM-025 | database-integrity | OPS-17 | - | devops-infrastructure | |
| NOT_STARTED | REM-016 | database-integrity | DB-14 | required | security-remediation | |

- [ ] Checkpoint 1: validation set run, reports reviewed, conflicts resolved, next batch approved

## Batch 2 — Stabilisation

| Status | Task | Agent | Findings | Approval | Reviewer | Evidence (PR / test run) |
|---|---|---|---|---|---|---|
| NOT_STARTED | REM-027 | testing-qa | QA-19, QA-20 | - | frontend-remediation | |
| NOT_STARTED | REM-028 | testing-qa | QA-13 | - | backend-remediation | |
| NOT_STARTED | REM-029 | performance-optimization | OPS-12, PERF-01 | - | frontend-remediation | |
| NOT_STARTED | REM-030 | devops-infrastructure | OPS-04, DB-17, HYG-09, HYG-05, HYG-01, HYG-03, OPS-15, FE-38 | required | documentation-devex | |
| NOT_STARTED | REM-032 | devops-infrastructure | OPS-07, SRV-39, SRV-38 | required | backend-remediation | |
| NOT_STARTED | REM-033 | frontend-remediation | FE-08, FE-12, FE-17, FE-46 | - | testing-qa | |
| NOT_STARTED | REM-035 | backend-remediation | SRV-33, FE-47 | - | frontend-remediation | |
| NOT_STARTED | REM-036 | backend-remediation | SRV-41 | - | devops-infrastructure | |
| NOT_STARTED | REM-038 | database-integrity | DB-06, DB-33, DB-25 | required | backend-remediation | |
| NOT_STARTED | REM-042 | backend-remediation | FE-07 | - | security-remediation | |
| NOT_STARTED | REM-069 | security-remediation | SRV-16, SRV-17 | - | backend-remediation | |
| NOT_STARTED | REM-026 | devops-infrastructure | OPS-01, OPS-13 | required | testing-qa | |
| NOT_STARTED | REM-031 | documentation-devex | OPS-05, DOC-01, DOC-12 | - | devops-infrastructure | |
| NOT_STARTED | REM-034 | frontend-remediation | FE-15, FE-16, FE-13 | - | backend-remediation | |
| NOT_STARTED | REM-037 | documentation-devex | DOC-02, DOC-03, DOC-04, DOC-15 | - | testing-qa | |

- [ ] Checkpoint 2: validation set run, reports reviewed, conflicts resolved, next batch approved

## Batch 3 — Structural Improvements

| Status | Task | Agent | Findings | Approval | Reviewer | Evidence (PR / test run) |
|---|---|---|---|---|---|---|
| NOT_STARTED | REM-041 | database-integrity | DB-08, DB-22, DB-21, DB-23, DB-20, DB-18 | required | security-remediation | |
| NOT_STARTED | REM-045 | database-integrity | DB-10, DB-31, DB-15, DB-11, HYG-08, DB-30, DB-26 | required | devops-infrastructure | |
| NOT_STARTED | REM-046 | backend-remediation | SRV-25, SRV-27, SRV-34, SRV-44, SRV-36 | - | testing-qa | |
| NOT_STARTED | REM-047 | backend-remediation | SRV-29, SRV-21, SRV-44 | - | testing-qa | |
| NOT_STARTED | REM-048 | database-integrity | SRV-29 | required | backend-remediation | |
| NOT_STARTED | REM-049 | backend-remediation | SRV-26, SRV-27, SRV-34, SRV-20, SRV-18 | required | database-integrity | |
| NOT_STARTED | REM-051 | architecture-debt | SRV-45, OPS-11, FE-42 | - | devops-infrastructure | |
| NOT_STARTED | REM-054 | frontend-remediation | FE-35, FE-45 | - | performance-optimization | |
| NOT_STARTED | REM-055 | testing-qa | QA-02, QA-03, QA-04, QA-05, QA-06, QA-01, QA-10 | - | architecture-debt | |
| NOT_STARTED | REM-043 | security-remediation | SRV-13, SRV-14 | required | architecture-debt | |
| NOT_STARTED | REM-044 | database-integrity | DB-13, DB-29 | required | security-remediation | |
| NOT_STARTED | REM-050 | backend-remediation | SRV-22, SRV-20, SRV-44 | - | security-remediation | |
| NOT_STARTED | REM-053 | architecture-debt | FE-14, PERF-01 | - | frontend-remediation | |
| NOT_STARTED | REM-084 | architecture-debt | SRV-46 | - | backend-remediation | |
| NOT_STARTED | REM-052 | architecture-debt | FE-42, OPS-11, FE-43 | - | frontend-remediation | |
| NOT_STARTED | REM-056 | testing-qa | QA-14, QA-07, QA-15 | - | backend-remediation | |
| NOT_STARTED | REM-057 | architecture-debt | DEP-02, DEP-05, FE-38, DEP-03 | required | devops-infrastructure | |

- [ ] Checkpoint 3: validation set run, reports reviewed, conflicts resolved, next batch approved

## Batch 4 — Feature Completeness

| Status | Task | Agent | Findings | Approval | Reviewer | Evidence (PR / test run) |
|---|---|---|---|---|---|---|
| NOT_STARTED | REM-018 | devops-infrastructure | DEP-06, DEP-03 | required | architecture-debt | |
| NOT_STARTED | REM-058 | frontend-remediation | FE-21, FE-24 | - | testing-qa | |
| NOT_STARTED | REM-059 | backend-remediation | SRV-05, SRV-06 | required | testing-qa | |
| NOT_STARTED | REM-060 | database-integrity | SRV-04 | required | backend-remediation | |
| NOT_STARTED | REM-061 | frontend-remediation | FE-02, FE-03, FE-01, FE-05, FE-06 | - | security-remediation | |
| NOT_STARTED | REM-063 | backend-remediation | SRV-15, SRV-19, SRV-23 | - | security-remediation | |
| NOT_STARTED | REM-068 | security-remediation | FE-52 | required | frontend-remediation | |
| NOT_STARTED | REM-070 | database-integrity | DB-12 | required | performance-optimization | |
| NOT_STARTED | REM-072 | performance-optimization | FE-36 | - | frontend-remediation | |
| NOT_STARTED | REM-062 | backend-remediation | SRV-31, SRV-30, DB-32, SRV-42 | required | database-integrity | |
| NOT_STARTED | REM-064 | database-integrity | DB-24, SRV-49 | required | security-remediation | |
| NOT_STARTED | REM-065 | frontend-remediation | FE-26, FE-27, FE-28, FE-29, FE-30, FE-31, FE-32, FE-33, FE-19 | - | testing-qa | |
| NOT_STARTED | REM-067 | database-integrity | DB-07, DB-09 | required | security-remediation | |

- [ ] Checkpoint 4: validation set run, reports reviewed, conflicts resolved, next batch approved

## Batch 5 — Quality & Optimisation

| Status | Task | Agent | Findings | Approval | Reviewer | Evidence (PR / test run) |
|---|---|---|---|---|---|---|
| NOT_STARTED | REM-066 | frontend-remediation | FE-45, FE-49, FE-47, FE-48, FE-22, FE-23, FE-09, FE-04, FE-44, FE-20, FE-50, FE-51, FE-53 | - | documentation-devex | |
| NOT_STARTED | REM-071 | backend-remediation | FE-18, FE-39 | required | performance-optimization | |
| NOT_STARTED | REM-073 | frontend-remediation | FE-37, FE-46 | - | security-remediation | |
| NOT_STARTED | REM-075 | devops-infrastructure | SRV-50, OPS-08 | required | backend-remediation | |
| NOT_STARTED | REM-076 | devops-infrastructure | OPS-10, HYG-06, QA-16, HYG-10 | required | architecture-debt | |
| NOT_STARTED | REM-077 | devops-infrastructure | OPS-09 | required | database-integrity | |
| NOT_STARTED | REM-079 | documentation-devex | DOC-05, DOC-06, DOC-07, DOC-08, DOC-10, DOC-11, DOC-13, DOC-14, DOC-17, OPS-06 | - | architecture-debt | |
| NOT_STARTED | REM-081 | testing-qa | QA-11, OPS-16 | - | documentation-devex | |
| NOT_STARTED | REM-074 | performance-optimization | FE-41 | - | frontend-remediation | |
| NOT_STARTED | REM-078 | testing-qa | QA-08 | required | devops-infrastructure | |
| NOT_STARTED | REM-080 | backend-remediation | SRV-33, FE-47 | - | security-remediation | |
| NOT_STARTED | REM-082 | architecture-debt | SRV-47 | required | backend-remediation | |

- [ ] Checkpoint 5: validation set run, reports reviewed, conflicts resolved, next batch approved

## Batch 6 — Final Validation

| Status | Task | Agent | Findings | Approval | Reviewer | Evidence (PR / test run) |
|---|---|---|---|---|---|---|
| NOT_STARTED | REM-083 | testing-qa | - | required | orchestrator | |

- [ ] Checkpoint 6: validation set run, reports reviewed, conflicts resolved, next batch approved

## Dispositions without an execution task

- [ ] SRV-11 integer paise — DEFERRED (recorded in closure report)
- [ ] FE-40 direct uploads — DEFERRED
- [ ] HYG-10 git history — WON'T FIX with justification
- [ ] HYG-02 vendored skills — decision D14

## Closure

- [ ] Every row in REMEDIATION_TASK_REGISTRY.csv has a terminal status with evidence
- [ ] CLOSURE_REPORT.md published (REM-083)
- [ ] docs/repository-audit/MASTER_FINDINGS.csv Status column updated
