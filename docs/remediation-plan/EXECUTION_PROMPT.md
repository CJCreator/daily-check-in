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
