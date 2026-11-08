# Agent Swarm Architecture

## 1. Verified execution substrate

Checked against the tools available in this Claude Code session (not assumed):

| Capability | Available | How it is used in this plan |
|---|---|---|
| Spawn a subagent with a specific model | Yes (`Agent` tool, `model: haiku`) | Every worker runs on Claude Haiku; the orchestrator runs on the strongest available planning model |
| Named agent roles with tool allow-lists | Yes (`.claude/agents/<name>.md` frontmatter: `model`, tools) | REM-009 adds nine role definitions; until then the orchestrator passes the role brief inline |
| Parallel launches | Yes (several `Agent` calls in one turn, `run_in_background`) | Waves launch up to the concurrency ceiling at once |
| Isolated working copy per agent | Yes (`isolation: "worktree"`) | Each task runs in its own worktree on branch `rem/<batch>/<task-id>` |
| Resume an agent with its context | Yes (`SendMessage` to the agent id) | Used for review feedback loops without re-briefing |
| Deterministic multi-agent scripts | Yes (`Workflow` tool) but only with explicit user opt-in | Optional for Batch 5 sweeps (REM-066, REM-080); not required |
| Shared memory between agents | No | All coordination is through task specs in and reports out, merged by the orchestrator |
| Agent self-escalation of permissions | No, and forbidden | Agents never change permission settings, CLAUDE.md/AGENTS.md or hooks; requests to do so are reported, not executed |

Fallback when worktree isolation is not available: sequential execution per owned-file set on dedicated branches; the parallel groups in `EXECUTION_BATCHES.md` remain valid as an ordering.

## 2. Topology

```
                     ┌────────────────────────────────┐
                     │  Orchestrator (planning model) │
                     │  registry · DAG · approvals ·  │
                     │  merge · checkpoints · QA      │
                     └──────┬──────────┬──────────────┘
          task spec ↓       │          │       ↑ report (protocol §5)
   ┌────────────┬───────────┴──┬───────┴──────┬─────────────┬────────────┐
   │ security   │ backend      │ frontend     │ database    │ testing-qa │
   │ remediation│ remediation  │ remediation  │ integrity   │            │
   ├────────────┼──────────────┼──────────────┼─────────────┼────────────┤
   │ performance│ devops-infra │ documentation│ architecture│            │
   │ optimisation│             │ -devex       │ -debt       │            │
   └────────────┴──────────────┴──────────────┴─────────────┴────────────┘
   each worker: Claude Haiku · own worktree · owned files only · one task at a time
```

## 3. Roles, responsibilities, restrictions

| Agent | Owns (this plan) | Must not |
|---|---|---|
| **security-remediation** (6 tasks) | Seed and break-glass script hardening, parser replacement, authority consolidation in TypeScript, invite redirect, CSP enforcement | Change authentication architecture (Supabase Auth, session storage, middleware contract) without D1/D13 approval; touch production; weaken any existing check |
| **backend-remediation** (16 tasks) | F&F, payroll, approvals, employee, reimbursements/access/onboarding server logic; error helpers; notify timeouts; tax tables; idempotency; validation; error sweep | Edit migrations (author only REM-049's 0108 under DB review); edit UI; widen scope beyond owned files |
| **frontend-remediation** (12 tasks) | Leave balances scoping, approvals keyboard and deferred commits, client states, data-layer fixes, shell-in-layout, forms, navigation, accessibility, copy sweep, PII on demand | Call Supabase directly for writes; edit `src/lib/*.functions.ts` or `*.server.ts`; change RLS or grants |
| **database-integrity** (17 tasks) | Every migration 0099–0114, restore path, kit regeneration, ledger decision, grant matrix, SQL authority, retention safeguards, token hashing, indexes | Destructive migrations (DROP TABLE/COLUMN, data deletion) without explicit approval; any production database action; CONCURRENTLY inside the kit transaction |
| **testing-qa** (7 tasks) | Playwright fixture and specs, coverage shortfall, suite clean-up, tests for extracted modules, nightly journey, perf honesty, final validation | Edit `src/**` to make tests pass; skip, quarantine or delete failing tests to go green; mark coverage met without the gate script |
| **performance-optimization** (3 tasks) | Budget harness, QueryState chunk, report grid, approvals freshness | Change data contracts; "optimise" without a measurement before and after |
| **devops-infrastructure** (9 tasks) | Swarm enablement, lockfile, CI, hygiene, cron heartbeats, dependency upgrades, observability, automation, backups | Push to `main`; rewrite history (Lovable sync); add secrets to the repo; change deployment target |
| **documentation-devex** (3 tasks) | Local stack and README, CI docs reconciliation, documentation regeneration | Document behaviour it has not verified in code; alter ADR decisions (only status and corrections) |
| **architecture-debt** (8 tasks) | Authority map, extraction pattern, lint/type nets, clean-up sweep, data split, cycle breaking, pruning, typed client | Large rewrites; moving state machines out of SQL; changing public behaviour without a test |
| **orchestrator** (1 task + all coordination) | Decision pack, registry, assignment, merges, checkpoints, closure | Merge agent code unreviewed; accept COMPLETED without acceptance evidence |

Reviewer pairing: each task names a reviewer agent (see `AGENT_TASK_ASSIGNMENTS.md`); the reviewer reads the diff and the report against acceptance criteria and returns APPROVE or CHANGES with reasons. Security-sensitive tasks (migrations, authority, scripts) always have `security-remediation` or `database-integrity` as reviewer; the orchestrator reviews both.

## 4. Context management

Each worker receives only: its task spec (from `AGENT_TASK_ASSIGNMENTS.md`), the registry rows for its finding IDs, the cited report sections (file:line excerpts), `AGENTS.md` and `CONTEXT.md`, the relevant design memo from Batch 0, and the list of owned and restricted files. Workers may read any file but may write only owned files. They are not given the whole audit, other agents' tasks, or secrets. Reports are capped at ~600 words plus structured fields.

## 5. Communication protocol

Every worker ends with a report containing exactly these fields:

```
task_id:            REM-0xx
assigned_findings:  [IDs]
status:             NOT_STARTED | READY | IN_PROGRESS | BLOCKED | REVIEW_REQUIRED | COMPLETED | FAILED | DEFERRED
investigation:      what was confirmed or refuted, with file:line
files_inspected:    [paths]
files_changed:      [paths]            # must be subset of owned_files
changes:            bullet list, one per behaviour change
tests_executed:     [commands]
test_results:       pass/fail counts and the exact failing names
acceptance_check:   criterion -> met | unmet (evidence)
remaining_issues:   unmet criteria and why
risks:              what could regress; what was not verified
dependencies_found: tasks or decisions this now depends on
new_issues:         NEW-<task>-<n>: description, linked finding ID (not fixed here)
```

Rules: a worker sets COMPLETED only when every acceptance criterion is met with evidence; otherwise REVIEW_REQUIRED (done, needs judgement), BLOCKED (needs a decision or another task), or FAILED. Scope never expands silently: anything outside the spec becomes a `new_issues` entry. Workers never claim a test passed that did not run.

## 6. Orchestrator duties per wave

1. Confirm prerequisites COMPLETED and approvals recorded; set tasks READY.
2. Launch the wave (respecting the ceiling and parallel groups), one worktree per task.
3. On each report: verify `files_changed ⊆ owned_files`; run the task's validation commands independently; check acceptance criteria; request the reviewer's verdict.
4. Reject incomplete or over-scoped work (FAILED or back to IN_PROGRESS via `SendMessage` with the exact unmet criteria).
5. Merge accepted branches into `rem/integration-<batch>` in dependency order; run the checkpoint validation set (`VALIDATION_STRATEGY.md`).
6. Update `IMPLEMENTATION_CHECKLIST.md` and registry statuses; log new issues as registry rows linked to their finding.
7. Approve the next wave only when the checkpoint is green.

The orchestrator does not trust agent-generated code or claims; every COMPLETED task has an orchestrator-run validation record.

## 7. Concurrency recommendation

- Default ceiling: **4 concurrent workers**. Rationale: the repository is a single-context app with shared configuration files and sequential migration numbering; beyond four, merge review becomes the bottleneck and collision risk rises.
- Waves with a migration, an authority change or a route-wide edit (REM-041, REM-043/044, REM-053/054): **3**.
- Tasks editing `package.json`, `eslint.config.js`, `ci.yml`, `bun.lock`: **1 at a time** (already sequenced by dependency edges).
- Batch 0 investigations are read-only and may run at 5.

## 8. Branching and integration

`main` is never written by agents (Lovable sync). Integration branches `rem/integration-<batch>` start from the previous integration branch; task branches `rem/<batch>/<task-id>` start from the current integration branch. Merges are plain merges or fast-forwards; no rebase, amend or force-push of anything that has been pushed (AGENTS.md). Promotion of an integration branch to `main` is a human decision at each checkpoint.
