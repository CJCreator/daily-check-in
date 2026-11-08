# Remediation Master Plan

Plan date: 2026-11-08 · Source of truth: `docs/repository-audit/` (commit `1e68083`) · Status: **planning only, awaiting approval**. Nothing in this plan has been executed; no application code, dependency or configuration was changed while producing it.

## 1. Mission and scope

Resolve every finding of the repository audit of CheckInDaily (191 findings: 1 P0, 22 P1, 78 P2, 90 P3) through controlled batches of parallel Claude Haiku worker agents coordinated by a single orchestrator, without regressing the strong database-enforced security core the audit confirmed. Every finding receives a disposition (Fix 144, Refactor 27, Enhance 11, Investigate 6, Defer 2, Won't fix 1); every executed disposition maps to one of 82 remediation tasks (`REM-001`…`REM-084`, two IDs intentionally unused) in `REMEDIATION_TASK_REGISTRY.csv`.

## 2. Input validation

| Check | Result |
|---|---|
| Reports present | All eleven required reports exist in `docs/repository-audit/` |
| Canonical registry | `MASTER_FINDINGS.csv`: 191 rows, 191 unique IDs |
| ID consistency | Every ID cited in the ten Markdown reports resolves to a CSV row, except six identifiers that appear only in prose: `HYG-07` (alias of OPS-11/FE-42), `QA-12` (alias of DOC-15), `SRV-32`, `DEP-04` (positive notes, no action), `DOC-16`, `HYG-04` (minor notes folded into REM-079 and REM-030). They are recorded as alias rows at the end of the registry, not as new findings. |
| Duplicates | Cross-report overlaps are already consolidated in the CSV (e.g. FE-07 and DB-08 are the UI and database sides of one gap; SRV-33 and FE-47 are the server and client sides of error leakage). The registry keeps them as separate findings mapped to coordinated tasks. |
| Conflicts | One recommendation conflict found: the audit's TESTING report proposes a "nightly real-backend journey" while QA-19 insists the browser suite stay fully mocked. Resolution: both; the mocked suite is the PR gate (REM-027), the real-backend journey is nightly (REM-078). |
| Outdated findings | None: the repository is unchanged since the audit (`origin/main` = `4755274`). |
| Severity sanity | Kept as audited. Two findings are escalated in execution order rather than severity: DB-02 and DB-03 are P1 but scheduled in Batch 1 with the P0 because they are cheap and security-relevant. |

## 3. Strategy in one page

1. **Decide first, then fix.** Batch 0 collects the 16 human decisions (D1–D16 in `HUMAN_APPROVALS_REQUIRED.md`) and produces four design memos (restore path, migration ledger, authority map, handler-extraction pattern). Half of Batch 1 and most of Batch 3 are blocked on these.
2. **Protect money and data before anything else.** Batch 1 (15 tasks, ~18 days) fixes the unrestorable backup (P0), both payroll-lock bypasses, the three F&F money defects, the sign-up takeover trigger, the two dangerous scripts, the vulnerable spreadsheet parser, and the three daily-use UI defects.
3. **Restore the safety net.** Batch 2 (15 tasks, ~17 days) makes a clean checkout install, build and test green, restores CI as three jobs with the real-Postgres tier mandatory, and gives developers a reproducible local stack.
4. **Change structure only under tests.** Batch 3 (17 tasks, ~50 days) extracts server handlers into testable modules (the critical path), turns the grant matrix and the authority model into tested code, and resolves the migration-ledger split. Every route file is touched twice (shell move, data split), so those two tasks are strictly sequential.
5. **Complete features, then optimise and observe.** Batches 4 and 5 (25 tasks, ~59 days) add FY-aware tax, encashment policy, navigation completeness, accessibility, indexes, bounded payloads, observability, backups and automation.
6. **Close with evidence.** Batch 6 re-runs every gate and publishes a closure report in which each of the 191 findings has a terminal status.

## 4. Numbers

| Metric | Value |
|---|---|
| Audit findings | 191 (P0 1, P1 22, P2 78, P3 90) |
| Remediation tasks | 82 |
| Tasks per batch (effort) | B0 9 (8 d) · B1 15 (18.25 d) · B2 15 (16.5 d) · B3 17 (49.5 d) · B4 13 (23.5 d) · B5 12 (35.5 d) · B6 1 (2 d) |
| Engineering effort | **153 engineering days** (sum of task estimates; excludes review, approvals, and rework) |
| Agents | 9 specialised Haiku worker roles + 1 orchestrator (strongest available model) |
| Recommended concurrency | 4 workers per wave; 3 in waves containing a migration or an authority change; 1 for any task that edits a shared configuration file |
| Tasks needing human approval | 36 (migrations, dependency changes, auth-adjacent behaviour, CI workflow, infrastructure) |
| Critical path | REM-007 → REM-019 → REM-046/047/049 → REM-050 → REM-043 → REM-056 → REM-083 ≈ 21 sequential backend days |

**Calendar duration** depends on approval latency and how many agents run per wave; with four concurrent workers and prompt approvals the batches are bounded below by the critical path (~21 working days of sequential backend work plus review), not by total effort. **Agent execution time** (wall-clock Haiku runtime) is a fraction of engineering days and is not estimated here; review and integration dominate. No duration is guaranteed.

## 5. Execution model (verified against this Claude Code session)

Claude Code in this session exposes the following mechanisms, confirmed from the available tool surface rather than assumed:

- **Subagents** via the `Agent` tool: named agent types, per-call `model` override (including `haiku`), `run_in_background`, `isolation: "worktree"` (each agent in its own git worktree), parallel launches in one turn, and `SendMessage` to resume an agent with its context. Custom roles are defined as `.claude/agents/<name>.md` with `model: haiku` frontmatter and tool allow-lists; the repository has none today (REM-009 creates them).
- **Workflow tool** for deterministic multi-agent scripts exists but requires the user to opt in explicitly ("use a workflow"); the plan therefore defaults to orchestrator-driven subagents and names the Workflow tool as an optional accelerator for Batch 5 sweeps.
- **No shared mutable state between agents**: handoffs are explicit through task specs (input) and the report protocol (output), merged by the orchestrator.

Fallback if worktree isolation is unavailable in a given environment: one agent at a time per owned-file set, each on its own branch `rem/<batch>/<task-id>` created from `rem/integration-<batch-1>`.

## 6. Batches at a glance

| Batch | Purpose | Entry condition | Exit (integration checkpoint) |
|---|---|---|---|
| 0 Investigation & Design | Decisions D1–D16; memos REM-002…008; swarm enablement REM-009 | Plan approved | Decisions recorded; designs approved by orchestrator |
| 1 Critical Fixes | P0 restore path; lock bypasses; F&F money; sign-up trigger; scripts; parser; daily-use UI; lockfile; two red tests | Batch 0 exit | Unit suite green; migrations 0099–0101 replay; DR drill passes; browser suite green with stubbed probe |
| 2 Stabilisation | CI three jobs; coverage; budgets; hygiene; local stack; cron heartbeats; client states; error helpers; docs reconciled | Batch 1 exit | All CI jobs green on `rem/integration-2`; clean-clone dry run succeeds |
| 3 Structural | Grant matrix; authority model (TS + SQL); ledger decision executed; handler extraction (payroll, approvals, employee, reimbursements/access/onboarding); lint and type nets; data split; shell in layout; test clean-up; tests for extracted modules; pruning | Batch 2 exit + D1, D3 | Write-matrix and authority tests green; coverage gate on extracted modules; zero same-file conflicts in merge |
| 4 Feature Completeness | FY tax; encashment; navigation; idempotency; validation; retention; accessibility; token hashing; CSP; indexes; forms | Batch 3 exit + D5, D6 | Per-task acceptance; a11y suite green; migrations 0109–0113 replay |
| 5 Quality & Optimisation | Copy/error sweep; counts view; grid perf; PII on demand; observability; automation; backups; nightly journey; docs regeneration; error sweep; perf honesty; typed client (stretch) | Batch 4 exit | Nightly journey green; alerts verified; docs cross-read |
| 6 Final Validation | REM-083 closure | Batch 5 exit | Every finding terminal; closure report |

Detailed waves, parallel groups and checkpoints: `EXECUTION_BATCHES.md`. DAG: `DEPENDENCY_GRAPH.md`.

## 7. Rollback strategy

| Failure | Recovery |
|---|---|
| Failed implementation (acceptance unmet) | Task stays REVIEW_REQUIRED → FAILED; branch discarded; task re-specified and reassigned. Nothing merges to the integration branch until accepted. |
| Regression found at a checkpoint | Revert the offending task branch merge on `rem/integration-N` (plain `git revert`, never history rewrite, per AGENTS.md); re-run the checkpoint set. |
| Agent conflict (two agents edited one file) | Prevented by ownership matrix; if it occurs, the later task is FAILED, its branch dropped, and re-run after the earlier merge. |
| Broken build on integration branch | Block the batch; bisect by task branch; revert; fix forward in a new task. |
| Failed migration on replay | Migration file corrected in place **only while unreleased**; once included in a regenerated catch-up kit that has been applied anywhere, a new compensating migration is written instead. Production is never touched by agents; the kit is applied by a human following the runbook. |
| Lockfile or dependency breakage | `bun.lock` reverted to the previous commit; dependency task re-planned. |

## 8. Completion criteria

Repository remediation is complete when: every row in `REMEDIATION_TASK_REGISTRY.csv` is COMPLETED, DEFERRED (with a dated justification) or WON'T FIX (with justification); all three CI jobs, `bun audit --audit-level high`, the real-database suite with `TEST_DATABASE_URL`, `verify-production.sql` on a fresh replay and the Playwright suites are green; the DR drill has passed on the current schema; the closure report is published; and `docs/repository-audit/MASTER_FINDINGS.csv` statuses are updated.

Items that cannot be resolved by agents alone: production configuration (`app_base_url`, token rotation, backup destination, nightly Supabase project), statutory parameters (FY 2026-27 slabs, ESI rule), policy decisions (encashment, late approvals, admin capabilities), the CI token scope, and acceptance of the two deferrals.

## 9. Documents in this plan

| File | Purpose |
|---|---|
| `REMEDIATION_TASK_REGISTRY.csv` | One record per finding (191 + 6 alias rows): root cause, remediation, outcome, files, modules, dependencies, complexity, risk, validation, acceptance, disposition, agent, batch, effort, approvals |
| `AGENT_SWARM_ARCHITECTURE.md` | Roles, restrictions, communication protocol, orchestrator duties |
| `AGENT_TASK_ASSIGNMENTS.md` | 82 task specifications in the standard YAML form, grouped by agent |
| `EXECUTION_BATCHES.md` | Waves, parallel groups, checkpoints, critical path, bottlenecks |
| `DEPENDENCY_GRAPH.md` | Mermaid DAG, roots, fan-out |
| `FILE_OWNERSHIP_MATRIX.csv` | Task → agent → owned/read-only files, with sequencing notes |
| `RISK_REGISTER.md` | 18 implementation risks with triggers and mitigations |
| `VALIDATION_STRATEGY.md` | Quality gates per batch, regression sets, acceptance rules |
| `IMPLEMENTATION_CHECKLIST.md` | Tracking list with status vocabulary |
| `HUMAN_APPROVALS_REQUIRED.md` | Decisions D1–D16 and per-task approvals |
| `AGENT_TASK_TEMPLATES.md` | Prompt templates and agent definitions for Haiku workers |
