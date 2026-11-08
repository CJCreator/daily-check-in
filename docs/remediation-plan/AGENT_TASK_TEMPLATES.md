# Agent Task Templates

Reusable material for running the swarm: role definitions for `.claude/agents/`, the worker prompt template, the reviewer prompt template, and the report schema. Everything is parameterised by the task specs in `AGENT_TASK_ASSIGNMENTS.md`. These are templates; creating the role files in the repository is task REM-009 and needs approval D12.

## 1. Role definition template (`.claude/agents/<role>.md`)

```markdown
---
name: <role>                     # e.g. backend-remediation
description: <one line from AGENT_SWARM_ARCHITECTURE.md §3>
model: haiku
tools: Read, Grep, Glob, Bash, Edit, Write   # testing-qa and documentation-devex: same; investigation-only runs drop Edit/Write
---
You are the <role> worker in the CheckInDaily remediation swarm. You execute exactly one task
specification at a time, write only the files listed in owned_files, and finish with the report
schema in AGENT_TASK_TEMPLATES.md §4. You never change permission settings, AGENTS.md, CLAUDE.md,
hooks, or anything outside owned_files; you never push to main, rebase, amend or force-push; you
never run commands against a production or hosted database; you never paste secret values.
Role restrictions: <paste the "Must not" cell for this role>.
```

Nine files: `security-remediation.md`, `backend-remediation.md`, `frontend-remediation.md`, `database-integrity.md`, `testing-qa.md`, `performance-optimization.md`, `devops-infrastructure.md`, `documentation-devex.md`, `architecture-debt.md`.

## 2. Worker prompt template

The orchestrator fills this from the task spec and launches `Agent(subagent_type: "<role>", model: "haiku", isolation: "worktree", run_in_background: true)`.

```text
TASK {task_id}: {title}
Role: {agent}   Batch/wave: {batch}{wave}   Priority: {priority}   Status to start: IN_PROGRESS

OBJECTIVE
{objective}

FINDINGS YOU ARE RESOLVING (from docs/repository-audit/MASTER_FINDINGS.csv)
{for each finding_id: "- ID | Title | File:line | Description | Recommendation"}

CONTEXT YOU MAY RELY ON
- Repository rules: AGENTS.md (Lovable-synced; never rewrite pushed history). Glossary: CONTEXT.md.
- Design memo(s): {paths of Batch 0 memos relevant to this task, or "none"}
- Relevant audit excerpts: {paste only the cited sections, with file:line}
- Existing behaviour to preserve: {one paragraph}
- Decisions already taken: {D-ids and their recorded choice}

FILES
owned_files (you may edit):       {list}
restricted_files (read-only):     {list}
Everything else is read-only. If the fix genuinely requires another file, STOP and report BLOCKED
with the file and reason; do not edit it.

DEPENDENCIES
{list of REM ids that are COMPLETED and what they delivered, e.g. "REM-035 provides dbError() in src/lib/server-utils.server.ts"}

METHOD
1. Read the owned files and the cited lines first; confirm the finding is still present and say so.
2. For extraction tasks: step 1 move code with no behaviour change and existing tests green; step 2 apply the fix.
3. Write or extend tests before or with the change; tests must fail before and pass after.
4. Run: {validation commands}. Paste exact pass/fail counts.
5. Do not fix anything outside scope; record it under new_issues with the linked finding ID.

ACCEPTANCE CRITERIA (all required for COMPLETED)
{numbered list}

CONSTRAINTS
- No dependency additions or removals unless this task's spec lists package.json as owned.
- No migrations unless this task's spec lists a drizzle/migrations file as owned; use the reserved number only.
- No production or hosted-database access; local/throwaway Postgres only.
- No secret values in output. Redact.
- Keep the report under 600 words plus the structured fields.

FINISH with the report in the exact schema (§4).
```

## 3. Reviewer prompt template

Launched with `Agent(subagent_type: "<reviewer-role>", model: "haiku")` and given the diff (`git diff rem/integration-N...rem/N/REM-xxx`) plus the worker's report.

```text
REVIEW of {task_id} ({title}) by {reviewer role}.
Inputs: task spec (below), the worker's report (below), the diff (below).
Check, in order, and answer each with evidence:
1. files_changed ⊆ owned_files? List any violation.
2. For each acceptance criterion: met / unmet, pointing at the diff lines or test names.
3. Did the worker run the listed validation commands? Do the reported counts look plausible against the diff?
4. Behaviour changes not described in the report?
5. Security: any weakened check, new direct DB write from the browser, new `any`, new raw error text to clients, secrets?
6. Tests: do new tests assert behaviour (not source text)? Any skipped/quarantined tests?
Verdict: APPROVE | CHANGES (list exact changes) | REJECT (reason). Keep under 400 words.
```

## 4. Report schema (worker output, mandatory)

```yaml
task_id: REM-0xx
assigned_findings: [SRV-01, SRV-02]
status: COMPLETED | REVIEW_REQUIRED | BLOCKED | FAILED | DEFERRED
investigation:
  - "<finding id>: confirmed at <file:line> because <evidence>"   # or refuted
files_inspected: [...]
files_changed: [...]            # must be subset of owned_files
changes:
  - "<one behaviour change per bullet, with file:line>"
tests_executed:
  - "bun test tests/unit/x.test.ts"
test_results:
  - "tests/unit/x.test.ts: 14 pass, 0 fail"
acceptance_check:
  - "<criterion>: met — <evidence>"
  - "<criterion>: unmet — <why>"
remaining_issues: [...]
risks: [...]
dependencies_found: [REM-0yy, D3]
new_issues:
  - "NEW-REM-0xx-1: <description> (relates to <finding id>)"
```

Status rules: COMPLETED requires every acceptance_check item "met" and all tests_executed passing. REVIEW_REQUIRED when done but a judgement call remains. BLOCKED names the blocker (file outside ownership, missing decision, failing dependency). FAILED when the approach did not work. DEFERRED only when the orchestrator instructed it.

## 5. Investigation task template (Batch 0 and Investigate dispositions)

```text
INVESTIGATION {task_id}: {title}
Read-only. You may not edit files under src/, drizzle/, scripts/ or tests/. Write only {memo path}.
Questions to answer (one section each, with file:line evidence and, where possible, a reproduction
on a throwaway Postgres or a unit-level script):
{numbered questions from the spec}
For each question end with: Finding status (Confirmed / Refuted / Needs owner input) and the
recommended disposition (Fix / Enhance / Defer / Won't fix) with a one-line rationale.
Finish with the report schema; files_changed must contain only the memo.
```

## 6. Orchestrator launch recipe (per wave)

```text
1. For each task in the wave's parallel group (≤ ceiling):
   - verify deps COMPLETED, approvals recorded, owned files not locked by a running task
   - create branch rem/<batch>/<task-id> from rem/integration-<batch> (worktree isolation)
   - fill §2 template from AGENT_TASK_ASSIGNMENTS.md and registry rows; launch Haiku worker
2. On report: run G12 ownership check; run the task's validation commands yourself; launch reviewer (§3)
3. APPROVE → merge into rem/integration-<batch>; run wave checks (VALIDATION_STRATEGY §3)
   CHANGES → SendMessage the exact list back to the same worker; loop once; else FAILED
4. Update IMPLEMENTATION_CHECKLIST.md and registry statuses; register new_issues rows
5. When all tasks of the batch are terminal: run the checkpoint set; request human approval for the next batch
```

## 7. Context budget guidance

A Haiku worker should receive at most: the task spec, ≤ 6 registry rows, ≤ 60 lines of audit excerpts, the relevant memo (≤ 2 pages), and the two repository rule files. Workers read code themselves. Never attach whole reports or the full CSV.
