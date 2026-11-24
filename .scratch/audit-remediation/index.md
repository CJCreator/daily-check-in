# Audit Remediation Master Tracker & Swarm Index

**Project:** Daily Check-In HRMS & Payroll Audit Remediation  
**Status Tracker:** Local Markdown Tickets under `.scratch/audit-remediation/issues/`  
**Total Tickets:** 35  
**Execution Strategy:** Multi-agent Swarm & Multi-session resumable execution.  

---

## Swarm & Multi-Session Execution Rules

1. **How to pick up work:**
   - Scan this index for the first ticket with **`Status: ready-for-agent`** whose **`Blocked by`** tickets are all **`resolved`**.
   - Before editing code, update that ticket's header to **`Status: claimed by <worker-name-or-session-id>`**.
2. **How to complete work:**
   - Execute the ticket's acceptance criteria and verify with the documented **Verification Command**.
   - Fill out the **Resolution Notes** at the bottom of the ticket file.
   - Update the ticket header to **`Status: resolved`**.
   - Check off the ticket box `- [x]` in this index table below.
3. **Resuming after session reset or quota limit:**
   - When a session ends or quota is exhausted, simply start a new session, read this `index.md`, and continue from the first remaining unblocked ticket.

---

## Master Ticket Index

### Phase 1: Stop-the-Line CI, Security & Test Integrity
*Unblock CI pull request gates, fix broken test assertions, and secure initial migrations.*

| # | Ticket | Priority | Effort | Blocked By | Status |
| :-: | :--- | :-: | :-: | :-: | :-: |
| 01 | - [x] [Normalize Prettier/CRLF Formatting & Add .gitattributes to Unblock CI](issues/01-ci-prettier-crlf-formatting.md) | **Critical** | **S** | None | `resolved` |
| 02 | - [x] [Fix TypeScript Fixture Typing Errors in Test Suite](issues/02-typecheck-test-fixtures.md) | **High** | **S** | None | `resolved` |
| 03 | - [x] [Update Cron Route Count Assertion in cron-job.test.ts](issues/03-cron-route-count-assertion.md) | **High** | **S** | None | `resolved` |
| 04 | - [x] [Align CockpitHome.tsx Query Regex in cockpit-home-own-balances.test.ts](issues/04-cockpit-balance-query-regex.md) | **High** | **S** | None | `resolved` |
| 05 | - [x] [Resolve Migration Numbering Collision & Sequential Ordering](issues/05-migration-numbering-collision.md) | **High** | **S** | None | `resolved` |
| 06 | - [x] [Decouple Pure Server Function Re-exports from *.functions.ts](issues/06-decouple-server-exports-from-rpc.md) | **High** | **S** | None | `resolved` |
| 07 | - [x] [Fix WCAG AA Contrast Tokens in DeclarationForm.tsx & departments.ts](issues/07-wcag-aa-contrast-tokens.md) | **High** | **S** | None | `resolved` |
| 08 | - [x] [Seed Missing cron_secrets Record for compoff_expiry Route](issues/08-seed-compoff-expiry-cron-secret.md) | **Low** | **S** | 05 | `resolved` |
| 09 | - [x] [Integrate Tests & Budget Verification into GitHub Actions CI](issues/09-integrate-tests-in-ci-pipeline.md) | **High** | **S** | 01, 02, 03, 04, 05, 06, 07 | `resolved` |

---

### Phase 2: Code Quality, Dead Code Pruning & PostgREST Error Sanitization
*Remove ~2,500 lines of dead UI code, prune 8 bloated NPM packages, and sanitize raw database error text.*

| # | Ticket | Priority | Effort | Blocked By | Status |
| :-: | :--- | :-: | :-: | :-: | :-: |
| 10 | - [x] [Delete 28 Unused Scaffolded UI Components in src/components/ui/](issues/10-delete-28-unused-ui-components.md) | **High** | **S** | 01, 09 | `resolved` |
| 11 | - [x] [Prune 8 Unused Heavyweight NPM Packages and Radix Dependencies](issues/11-prune-8-unused-npm-packages-and-radix-dependencies.md) | **High** | **S** | 10 | `resolved` |
| 12 | - [x] [Sanitize PostgREST Error Exposure (REM-035 / SRV-33) across Server Functions](issues/12-sanitize-postgrest-error-exposure-rem-035--srv-33-across-server-functions.md) | **High** | **M** | 01 | `resolved` |
| 13 | - [x] [Re-enable TypeScript Safety & Clean as any Escapes](issues/13-re-enable-core-typescript-safety-checks--eliminate-as-any-escapes.md) | **High** | **M** | 01 | `resolved` |
| 14 | - [x] [Increase Header Touch Targets to 44px in AppShell.tsx & Fix Test Assertion](issues/14-increase-header-touch-targets-to-44px-in-appshelltsx--fix-test-assertion.md) | **High** | **S** | 01 | `resolved` |
| 15 | - [x] [Eliminate Micro-Typography (<11px) Across 7 Production Components](issues/15-eliminate-micro-typography-11px-across-7-production-components.md) | **Medium** | **S** | 01 | `resolved` |
| 16 | - [x] [Hash Cron Bearer Tokens & Exclude Plaintext from DB Backups](issues/16-hash-cron-scheduler-bearer-tokens--exclude-plaintext-from-db-backups.md) | **Medium** | **S** | None | `resolved` |
| 17 | - [x] [Modernize README.md for Bun Runtime, .env Setup, and Phase 3 Architecture](issues/17-modernize-readme-and-setup.md) | **Medium** | **S** | None | `resolved` |
| 18 | - [x] [Harmonize package.json Overrides with bun.lock & Scope uuid Override](issues/18-harmonize-package-overrides.md) | **Medium** | **S** | None | `resolved` |

---

### Phase 3: Performance, Bundle Budgets & Interaction Accessibility
*Eliminate the 907 KB ExcelJS client chunk, satisfy asset budgets, and expand mobile touch targets.*

| # | Ticket | Priority | Effort | Blocked By | Status |
| :-: | :--- | :-: | :-: | :-: | :-: |
| 19 | - [x] [Migrate ExcelJS Workbook Generation to Server Functions](issues/19-server-side-exceljs-exports.md) | **High** | **M** | 10, 11 | `resolved` |
| 20 | - [x] [Decompose Monolithic data.ts to Satisfy Asset Budgets](issues/20-decompose-monolithic-data-ts.md) | **High** | **M** | 19 | `resolved` |
| 21 | - [x] [Batch Attendance Override Mutations and Audit Writes](issues/21-batch-attendance-overrides.md) | **High** | **M** | 12 | `resolved` |
| 22 | - [x] [Eliminate Static *.server Module Imports in *.functions.ts (REM-051)](issues/22-eliminate-static-server-imports-rem051.md) | **High** | **M** | 12 | `resolved` |
| 23 | - [x] [Enforce Domain & Scheme Allowlist on app_config.app_base_url](issues/23-harden-app-base-url-allowlist.md) | **Medium** | **S** | 05 | `resolved` |
| 24 | - [x] [Guard Cron Endpoints Against Unauthenticated DB Query Amplification](issues/24-guard-cron-dos-amplification.md) | **Medium** | **S** | None | `resolved` |
| 25 | - [x] [Extend Touch Targets for Table Grid Cells, Work Hours, and Auth Links](issues/25-extend-table-and-auth-touch-targets.md) | **Medium** | **M** | 14 | `resolved` |
| 26 | - [x] [Add Focus Trapping and Inert Backgrounds to Drawers & Dropdowns](issues/26-drawer-notification-focus-traps.md) | **Medium** | **M** | 14 | `resolved` |
| 27 | - [x] [Optimize In-Memory Pagination and Composite Index Sorting in fetch-all.ts](issues/27-optimize-pagination-composite-indexes.md) | **Medium** | **M** | 20 | `resolved` |
| 28 | - [x] [Implement Row Virtualization Across High-Density Tabular Screens](issues/28-table-row-virtualization.md) | **Medium** | **M** | 10 | `resolved` |

---

### Phase 4: Architectural Realignment & SSR Optimization
*Eliminate client query waterfalls, standardize mutation hooks, and organize vertical domain slices.*

| # | Ticket | Priority | Effort | Blocked By | Status |
| :-: | :--- | :-: | :-: | :-: | :-: |
| 29 | [Implement TanStack Router Parallel Loaders to Eliminate Waterfalls](issues/29-tanstack-router-parallel-loaders.md) | **High** | **L** | 20, 22 | `ready-for-human` |
| 30 | - [x] [Standardize useApprovalsActions on TanStack Query useMutation](issues/30-standardize-useapprovalsactions-mutations.md) | **Medium** | **M** | 21 | `resolved` |
| 31 | [Reorganize src/lib God Directory into Vertical Domain Feature Slices](issues/31-reorganize-lib-into-domain-slices.md) | **Medium** | **L** | 20, 22 | `ready-for-human` |
| 32 | - [x] [Enforce Centralized queryKeys Factory Usage Across Queries and Mutations](issues/32-enforce-querykeys-factory.md) | **Medium** | **M** | 20 | `resolved` |
| 33 | - [x] [Record Zoho Cliq Webhook Outbound Failures to audit_logs](issues/33-audit-zoho-cliq-webhook-failures.md) | **Low** | **S** | 12 | `resolved` |
| 34 | - [x] [Migrate UI Primitives from Deprecated React.forwardRef to React 19 Ref Props](issues/34-react-19-ref-props-migration.md) | **Low** | **M** | 10 | `resolved` |
| 35 | - [x] [Archive Historical SQL Cutover Scripts to scripts/archive/](issues/35-archive-historical-cutover-scripts.md) | **Low** | **S** | None | `resolved` |

---
*Created by Principal Engineering Audit for Swarm Orchestration.*
