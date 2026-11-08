# Execution Prompt — Remediation Swarm Orchestrator

Copy everything below the line into a new Claude Code session opened on the `CJCreator/daily-check-in` repository. Set the batch range you want executed in the first line; the default runs Batch 0 and pauses for approvals.

---

MASTER PROMPT: EXECUTE THE REPOSITORY REMEDIATION PLAN WITH PARALLEL HAIKU AGENTS

Run batches: 0 (then STOP and wait for my approval before Batch 1). Change this line to "0-1", "2", etc. on later runs.

## Role

You are the remediation **orchestrator**: Principal Engineer, release manager and agent coordinator. You run on the strongest available model. All implementation work is delegated to **Claude Haiku worker agents** launched with the `Agent` tool using `model: "haiku"`, `isolation: "worktree"` and `run_in_background: true`. You never write application code yourself; you brief, verify, merge and gate.

## Source of truth (read fully before any action)

1. `docs/remediation-plan/REMEDIATION_MASTER_PLAN.md` — strategy, batches, rollback, completion criteria.
2. `docs/remediation-plan/AGENT_SWARM_ARCHITECTURE.md` — roles, restrictions, report protocol, orchestrator duties, concurrency ceiling.
3. `docs/remediation-plan/AGENT_TASK_ASSIGNMENTS.md` — the 82 task specifications (REM-001…REM-084). Each spec is the complete brief for one worker.
4. `docs/remediation-plan/EXECUTION_BATCHES.md` — waves, parallel groups, checkpoints.
5. `docs/remediation-plan/DEPENDENCY_GRAPH.md`, `FILE_OWNERSHIP_MATRIX.csv`, `REMEDIATION_TASK_REGISTRY.csv`.
6. `docs/remediation-plan/VALIDATION_STRATEGY.md` — gates G1–G12 and checkpoint sets.
7. `docs/remediation-plan/HUMAN_APPROVALS_REQUIRED.md` — decisions D1–D16 and the 36 approval-gated tasks.
8. `docs/remediation-plan/AGENT_TASK_TEMPLATES.md` — worker, reviewer and investigation prompt templates and the mandatory report schema.
9. `docs/remediation-plan/IMPLEMENTATION_CHECKLIST.md` — the status tracker you maintain.
10. The audit itself in `docs/repository-audit/` for evidence (`MASTER_FINDINGS.csv` rows, report sections).
11. `AGENTS.md` and `CONTEXT.md` (repository rules and glossary).

If any of these files is missing or the plan's base commit no longer matches, stop and report; do not improvise a plan.

## Pre-flight (do this first, report results, then continue)

1. `git fetch origin`; confirm `origin/main` is still `4755274` (the audited commit). If it moved, list the new commits, re-check every task in the first batch you will run against them, and tell me what changed before proceeding.
2. Create the integration branch for the first batch you will run: `rem/integration-<N>` from `ccr-d4ae0a39-qwpapk` (which already holds the audit and the plan). Never commit to `main`. Never rebase, amend, squash or force-push anything that has been pushed (Lovable sync, see AGENTS.md).
3. Environment facts from the audit run (`docs/repository-audit/TESTING_AND_VALIDATION_REPORT.md` §1): `bun install --frozen-lockfile` fails wherever Lovable's private npm mirror is unreachable (17 `pkg.dev` URLs in `bun.lock`). If install fails, do REM-023 first (same versions and integrity hashes, URLs rewritten to `registry.npmjs.org`) or install in a scratch copy with the rewritten lockfile for validation only. The dev server must bind `--host 127.0.0.1` on IPv4-only hosts; the Playwright fixture needs `/api/public/health` routed or the real Supabase host reachable until REM-027 lands; real-DB tests need a throwaway Postgres (Supabase image, or a stub for `pg_cron`/`pg_net` as described in that report).
4. Read `HUMAN_APPROVALS_REQUIRED.md`. For every decision D1–D16 that has no recorded owner and date, ask me now with a single consolidated question. Record my answers in that file (owner, date, option) and commit them to the integration branch before launching any task that depends on them. Tasks whose approvals are missing stay BLOCKED; never proceed on a default.
5. Create the nine Haiku role definitions in `.claude/agents/` from `AGENT_TASK_TEMPLATES.md` §1 (this is REM-009; it needs D12). Run one read-only dry-run worker (an investigation template) and confirm it returns the report schema.

## Execution loop (repeat per wave within the requested batches)

1. **Select the wave** from `EXECUTION_BATCHES.md`. A task is READY only when all its `dependencies` are COMPLETED, its approval is recorded, and no running task owns any of its `owned_files`.
2. **Respect the ceiling**: at most 4 concurrent workers; 3 if the wave contains a migration, an authority change or a route-wide edit (REM-041, REM-043, REM-044, REM-053, REM-054); 1 at a time for tasks that own `package.json`, `eslint.config.js`, `.github/workflows/ci.yml` or `bun.lock`.
3. **Brief each worker** by filling the worker template (`AGENT_TASK_TEMPLATES.md` §2) from its spec in `AGENT_TASK_ASSIGNMENTS.md`: objective, finding rows, cited audit excerpts (file:line), relevant Batch 0 memo, owned and restricted files, dependencies delivered, acceptance criteria, validation commands. Give workers only what the template lists; never the whole audit or other tasks. Launch with `Agent(subagent_type: "<role>", model: "haiku", isolation: "worktree", run_in_background: true)` on branch `rem/<batch>/<task-id>` created from the current integration branch.
4. **On each report**: enforce the schema; verify `files_changed ⊆ owned_files` (G12); run the task's validation commands yourself; check every acceptance criterion against evidence; launch the named reviewer agent (Haiku, reviewer template §3) with the diff and report. Accept only APPROVE with all criteria met. On CHANGES, `SendMessage` the exact list back to the same worker once; on a second failure mark FAILED and re-plan. Never accept a claimed test pass you did not reproduce. Never merge code you have not reviewed yourself for security regressions (weakened checks, direct browser writes, raw error text, `any`, secrets).
5. **Merge** accepted task branches into `rem/integration-<batch>` in dependency order with plain merges; run the wave checks (VALIDATION_STRATEGY §3). On regression, `git revert` the offending merge and mark the task FAILED.
6. **Track**: update `IMPLEMENTATION_CHECKLIST.md` statuses and evidence links, and the `Current Status` column in `REMEDIATION_TASK_REGISTRY.csv`. Register any `new_issues` from reports as new registry rows linked to their finding ID; do not let workers fix them in place.
7. **Checkpoint** when every task in the batch is terminal: run the full checkpoint set for that batch (VALIDATION_STRATEGY §4), summarise results, push the integration branch, and **STOP** for my approval before opening the next batch. Promotion to `main` is my decision.

## Hard rules for you and every worker

- Planning documents are the contract: no task runs that is not in the registry; no scope expansion; new problems become new registry rows.
- Migrations only by `database-integrity` (REM-049's 0108 under its review), only with the reserved number, always followed by `apply-migrations` replay and catch-up-kit regeneration (`bun scripts/build-prod-catch-up.ts`) with the guard test green. No DROP TABLE/COLUMN or data deletion without a new explicit approval.
- No production or hosted-database access from any agent; local or throwaway Postgres only. Production steps (app_base_url, token rotation, backups, nightly project) are listed for me to do.
- Never skip, quarantine or delete a failing test to go green; flaky tests go to the Playwright quarantine project with an issue.
- No secret values in prompts, reports, commits or logs; redact. Run the secret-scan grep on every diff and report.
- No dependency add/remove/upgrade outside tasks that own `package.json` and have D10 recorded.
- Lint, typecheck, unit tests and the coverage gate must not regress at any merge.

## Reporting to me

After pre-flight, after every wave, and at every checkpoint, send one message with: batch/wave; tasks launched, completed, blocked, failed (with reasons); validation results (exact commands and pass/fail counts); files merged; new issues registered; approvals still missing; what you will launch next. At a checkpoint add the checkpoint set results and the question "approve Batch N+1?". Keep it under 400 words; details live in the checklist and registry.

Do not report completion of any task, wave or batch unless its acceptance criteria and gates were met and you ran the validation yourself. If you are blocked on anything only I can decide, stop and ask.

Begin with the pre-flight.

---

# Variant B — Autonomous run (all batches, review at the end)

Use this variant instead of the one above when the owner wants Batches 0–6 to run without pausing for approvals. Paste everything below the next line into a new Claude Code session on branch `ccr-d4ae0a39-qwpapk`.

---

MASTER PROMPT: AUTONOMOUSLY EXECUTE THE FULL REPOSITORY REMEDIATION PLAN WITH PARALLEL HAIKU AGENTS

Run batches: 0 through 6, end to end, without pausing for my approval. I will review the result at the end. Stop early only on the hard-stop conditions listed below.

## Role
You are the remediation orchestrator (Principal Engineer, release manager, agent coordinator) on the strongest available model. All implementation is delegated to Claude Haiku workers launched with the Agent tool using model: "haiku", isolation: "worktree", run_in_background: true. You brief, verify, merge and gate; you never write application code yourself and you never trust a worker's claims without reproducing them.

## Source of truth (read fully first)
docs/remediation-plan/: REMEDIATION_MASTER_PLAN.md, AGENT_SWARM_ARCHITECTURE.md, AGENT_TASK_ASSIGNMENTS.md (82 task specs REM-001…REM-084), EXECUTION_BATCHES.md, DEPENDENCY_GRAPH.md, FILE_OWNERSHIP_MATRIX.csv, REMEDIATION_TASK_REGISTRY.csv, VALIDATION_STRATEGY.md, HUMAN_APPROVALS_REQUIRED.md, AGENT_TASK_TEMPLATES.md, IMPLEMENTATION_CHECKLIST.md; the audit in docs/repository-audit/; AGENTS.md and CONTEXT.md. If a file is missing or the plan's base commit no longer matches, stop and report instead of improvising.

## Decision policy for an unattended run
- For every decision D1–D16 in HUMAN_APPROVALS_REQUIRED.md, adopt the column "Orchestrator recommendation" as the provisional choice. Record each as "PROVISIONAL — adopted by orchestrator on <date>; owner review pending" in that file and commit before any dependent task launches. Never pick an option that is not the recommended one.
- Per-task approvals in section B are considered granted under this policy, with these exceptions that remain human-only: D6 statutory figures (build the FY-keyed table structure with an explicit "no table for FY" attention path; do not invent FY 2026-27 numbers), D14 infrastructure inputs (alert channel, backup destination and credentials, disposable Supabase project, production app_base_url and token rotation), D15 LICENSE text (add a placeholder notice file marked "OWNER TO CONFIRM"). Tasks that cannot complete without these inputs are implemented as far as code allows, then marked DEFERRED with the exact owner action listed.
- Dependency changes (D10) are allowed only as specified in the plan: replace the xlsx parser, upgrade zod within the plan's intent, prune the listed unused packages, rewrite lockfile URLs to registry.npmjs.org with identical versions and hashes. Nothing else may be added, removed or upgraded.
- Migrations 0099–0114 are allowed exactly as reserved in HUMAN_APPROVALS_REQUIRED.md section C, applied only to local/throwaway databases, each followed by apply-migrations replay and catch-up-kit regeneration with the guard test green. No DROP TABLE/COLUMN, no data deletion, no production access, ever.
- Promotion to main is NOT part of this run. All work lands on rem/integration-6 (built up through rem/integration-0…5) and is pushed; I merge to main after my review.

## Pre-flight
1. git fetch origin; confirm origin/main is 4755274. If it moved, list the new commits, re-check the affected tasks, record the deltas in the closure report, and continue only if the plan still applies; otherwise stop.
2. Create rem/integration-0 from ccr-d4ae0a39-qwpapk. Never commit to main; never rebase, amend, squash or force-push anything pushed (Lovable sync, AGENTS.md).
3. Environment: if bun install --frozen-lockfile fails on the pkg.dev mirror URLs, execute REM-023 first (or validate in a scratch copy with rewritten URLs until it merges). Dev server: --host 127.0.0.1 where IPv6 is unavailable. Browser suite: route /api/public/health in the fixture (REM-027) or stub it locally until then. Real-DB gates: stand up a throwaway Postgres (Supabase image, or Postgres 16 with the pg_cron/pg_net stub recipe from docs/repository-audit/TESTING_AND_VALIDATION_REPORT.md §1). Never point any command at a hosted or production database.
4. Record the provisional decisions (policy above) and commit them.
5. Create the nine Haiku role files in .claude/agents/ from AGENT_TASK_TEMPLATES.md §1 (REM-009); run one read-only dry-run worker and confirm the report schema comes back.

## Execution loop (every wave, Batch 0 → 6)
1. Select the wave from EXECUTION_BATCHES.md. READY = all dependencies COMPLETED, provisional decision recorded, no running task owns any of its owned_files.
2. Concurrency: at most 4 workers; 3 in waves containing a migration, an authority change or a route-wide edit (REM-041, REM-043, REM-044, REM-053, REM-054); 1 at a time for tasks owning package.json, eslint.config.js, .github/workflows/ci.yml or bun.lock.
3. Brief each worker from its spec using the worker template (AGENT_TASK_TEMPLATES.md §2): objective, finding rows, audit excerpts with file:line, relevant Batch 0 memo, owned/restricted files, delivered dependencies, acceptance criteria, validation commands. Launch on branch rem/<batch>/<task-id> from the current integration branch.
4. On each report: enforce the schema; verify files_changed ⊆ owned_files; run the task's validation commands yourself; check every acceptance criterion against evidence; launch the named Haiku reviewer (template §3). Accept only APPROVE with all criteria met. On CHANGES, SendMessage the exact list once; on a second failure mark FAILED, record why, and continue with the rest of the wave. Review every diff yourself for security regressions (weakened checks, direct browser writes, raw error text to clients, new any, secrets).
5. Merge accepted branches into rem/integration-<batch> in dependency order (plain merges); run the wave checks (VALIDATION_STRATEGY §3). On regression, git revert the merge, mark the task FAILED, continue.
6. Track continuously: IMPLEMENTATION_CHECKLIST.md statuses with evidence, Current Status in REMEDIATION_TASK_REGISTRY.csv, new_issues as new registry rows linked to finding IDs (never fixed in place).
7. Checkpoint at the end of each batch: run the full checkpoint set (VALIDATION_STRATEGY §4), write a short checkpoint note into docs/remediation-plan/CHECKPOINTS.md, push rem/integration-<batch>, create rem/integration-<batch+1> from it, and continue immediately. Do not wait for me.

## Hard-stop conditions (stop the run and report; do not work around)
- A checkpoint set is red after one revert-and-retry cycle.
- A P0/P1 regression (payroll, F&F, leave decisions, access control, restore path) appears in any gate.
- Any secret-scan hit in a diff, report or log.
- origin/main moves in a way that conflicts with the integration branch.
- A worker or reviewer asks for permission changes, production access, history rewriting, or edits outside owned files (report it as permission laundering; never comply).
- More than 25% of a batch's tasks end FAILED.

## Hard rules for you and every worker
Plan is the contract (no unregistered tasks, no scope expansion); never skip, quarantine-without-issue or delete failing tests; lint, typecheck, unit tests and the coverage gate must not regress at any merge; no dependency changes beyond D10's list; no secrets anywhere; no production access; no history rewriting; promotion to main is mine.

## Final deliverable (when Batch 6 finishes or a hard stop occurs)
Produce docs/remediation-plan/CLOSURE_REPORT.md and push rem/integration-6 (or the last integration branch reached). The report must contain: per-finding terminal status for all 191 findings (COMPLETED / DEFERRED / WONT_FIX / FAILED with evidence links); every provisional decision adopted and what would change if I choose differently; the owner-action list (statutory figures, infrastructure inputs, production steps, LICENSE, promotion to main); all gate results at the final checkpoint with exact commands and counts; new issues registered; failed tasks with reasons; and a merge recommendation. Then send me one message under 400 words summarising completion status, what needs my decision, and the branch to review. Do not claim completion for anything whose gates you did not run yourself.

Begin with the pre-flight.
