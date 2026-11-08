# Human Approvals Required

Decisions and approvals that agents must not make. Each has an owner field to fill in, the tasks it unblocks, and a default the orchestrator will propose if asked, but **no task proceeds on a default without a recorded decision**.

## A. Decisions (Batch 0, task REM-001)

| ID | Decision | Options | Orchestrator recommendation | Unblocks | Decided by / date |
|---|---|---|---|---|---|
| D1 | Capability split between `admin` and `hr_admin` (who assigns roles, publishes payroll, manages payslip PDFs and branding, counts as HR-stage approver, is protected by the last-admin guard) | (a) keep `admin` as system-only (announcements, roles, settings, health, audit); (b) give `admin` all `hr_admin` org permissions too | (a), with storage and last-admin guards extended to `admin` | REM-006, REM-016, REM-043, REM-044 | PROVISIONAL — adopted by orchestrator on 2026-11-08; owner review pending. Choice: (a) admin stays system-only; storage and last-admin guards extended to admin. |
| D2 | Approval of a leave/regularization request dated inside a finalized or published payroll month | (a) refuse with a message pointing to next-period adjustment (ADR-0013); (b) allow and auto-create a payroll adjustment | (a) | REM-011, REM-012 | PROVISIONAL — adopted by orchestrator on 2026-11-08; owner review pending. Choice: (a) refuse with next-period adjustment message (ADR-0013). |
| D3 | Migration ledger | (A) remove drizzle-kit, journal and snapshots; SQL files + catch-up kits are the ledger; (B) journal all 99 migrations and generate kits from the journal | (A) | REM-005, REM-045 | PROVISIONAL — adopted by orchestrator on 2026-11-08; owner review pending. Choice: (A) drizzle-kit, journal and snapshots removed; SQL files and catch-up kits are the ledger. |
| D4 | Backup primary | (a) Supabase PITR / `pg_dump` with the JSON path as secondary; (b) keep JSON path as primary with status-deferred restore | (a) with (b) fixed anyway (REM-010) | REM-008, REM-010, REM-077 | PROVISIONAL — adopted by orchestrator on 2026-11-08; owner review pending. Choice: (a) Supabase PITR/pg_dump primary, JSON path secondary; JSON restore fixed under REM-010. |
| D5 | Leave encashment policy: which codes are encashable; treatment of negative balances (clamp vs offset) | per-code flag; clamp at zero | flag + clamp | REM-060 | PROVISIONAL — adopted by orchestrator on 2026-11-08; owner review pending. Choice: per-code encashable flag; negative balances clamped at zero. |
| D6 | Income-tax parameters for FY 2026-27 (slabs, standard deduction, 87A) and the rule when a FY has no table | owner supplies figures; unknown FY raises an attention item | attention item (never silently reuse the previous FY) | REM-059 | PROVISIONAL — adopted by orchestrator on 2026-11-08; owner review pending. Choice: FY-keyed table structure with explicit no-table-for-FY attention path. NO FY 2026-27 figures entered; owner must supply statutory values. |
| D7 | Statutory interpretations: ESI coverage persistence within a contribution period; gratuity 4y240d rule; joiner proration under fixed divisor | adopt / document / defer per item after REM-002 memo | decide after memo | REM-002 outcomes → Batch 4 tasks or closure | PROVISIONAL — adopted by orchestrator on 2026-11-08; owner review pending. No single recommendation exists; each ESI/gratuity/proration item is deferred to the REM-002 memo outcome. |
| D8 | Alumni accounts: must `active=false` at settlement, or should `has_role()` exclude `alumni`? Negative leave balances allowed (LOP) or blocked? | per REM-003 memo | exclude alumni in `has_role`; block negatives unless LOP branch exists | REM-003 outcomes | PROVISIONAL — adopted by orchestrator on 2026-11-08; owner review pending. Choice: exclude alumni in has_role(); block negative balances unless an LOP branch exists. |
| D9 | Vendored third-party skill pack under `.agents/skills` (102 files) | keep; prune to those `docs/agents/*.md` reference; remove | prune | REM-030 scope | PROVISIONAL — adopted by orchestrator on 2026-11-08; owner review pending. Choice: prune .agents/skills to files referenced by docs/agents/*.md. |
| D10 | Dependency changes: replace `xlsx` parser (SheetJS CDN build vs `exceljs`); upgrade `zod` across a major; prune 23 unused packages; regenerate lockfile against npmjs | approve each | approve all four | REM-017, REM-018, REM-023, REM-057 | PROVISIONAL — adopted by orchestrator on 2026-11-08; owner review pending. Choice: approve all four (xlsx replacement, zod major, prune 23 unused packages, lockfile to registry.npmjs.org). |
| D11 | Each new migration 0099–0114 (listed below) | approve per migration at review time | — | all migration tasks | PROVISIONAL — adopted by orchestrator on 2026-11-08; owner review pending. Choice: migrations 0099–0114 approved as reserved in section C, applied only to throwaway databases; each reviewed at task time. |
| D12 | CI workflow edits need a GitHub token with `workflow` scope (ci.yml comment); adding `.claude/agents/*.md` and `compose.yml` to the repository | approve | approve | REM-009, REM-026, REM-031, REM-076 | PROVISIONAL — adopted by orchestrator on 2026-11-08; owner review pending. Choice: approve (.claude/agents/*.md, compose.yml, CI workflow edits). |
| D13 | Enforce CSP (may affect Lovable preview embedding; frame-ancestors allow-list for the preview origin) | enforce now / keep report-only in preview | enforce in production, report-only in preview | REM-068 | PROVISIONAL — adopted by orchestrator on 2026-11-08; owner review pending. Choice: enforce in production, report-only in preview. |
| D14 | Infrastructure: alert channel for cron failures; off-site backup destination and credentials; disposable Supabase project for the nightly journey; production `app_base_url` and cron token rotation window | owner provides | — | REM-032, REM-067, REM-075, REM-077, REM-078 | NOT ADOPTED — human-only infrastructure input (alert channel, backup destination and credentials, disposable Supabase project, production app_base_url, token rotation). Dependent tasks implemented as far as code allows and marked DEFERRED with owner action. |
| D15 | Repository LICENSE and CODEOWNERS | owner chooses | private/proprietary notice if not open source | REM-076 | PROVISIONAL — adopted by orchestrator on 2026-11-08; owner review pending. Choice: placeholder LICENSE notice marked OWNER TO CONFIRM; CODEOWNERS placeholder. |
| D16 | Scope of large refactors: AppShell-in-layout and data.ts split (touch every route); typed database client (REM-082, 8 days, stretch) | approve / defer | approve REM-053/054; defer REM-082 if Batch 3 overruns | REM-053, REM-054, REM-082 | PROVISIONAL — adopted by orchestrator on 2026-11-08; owner review pending. Choice: approve REM-053/054; REM-082 deferred if Batch 3 overruns. |

## B. Per-task approvals (36 tasks)

| Task | Approval needed | Class |
|---|---|---|
| REM-001 | Every decision above | decisions |
| REM-005 | D3 | ledger |
| REM-006 | D1 | authority |
| REM-008 | D4 | DR |
| REM-009 | D12 (agent definitions in repo) | repo |
| REM-011 | D2; migration 0099 | migration, behaviour |
| REM-013 | migration 0100; auth-adjacent trigger; unique index data clean-up | migration, auth |
| REM-016 | migration 0101 | migration |
| REM-017 | D10 (parser) | dependency |
| REM-023 | D10 (lockfile) | dependency |
| REM-026 | D12 (workflow token) | CI |
| REM-030 | deleting tracked files (`.env`, assets, gitlink) | repo |
| REM-032 | D14 (production configuration) | infrastructure |
| REM-038 | migration 0102 | migration |
| REM-041 | migration 0103; grant revocation | migration, security |
| REM-043 | D1 | authority |
| REM-044 | D1; migrations 0104–0105 | migration, authority |
| REM-045 | D3; migration 0106; tooling removal | migration, tooling |
| REM-048 | migration 0107 | migration |
| REM-049 | migration 0108 | migration |
| REM-057 | D10 (pruning) | dependency |
| REM-018 | D10 (zod major) | dependency |
| REM-059 | D6 | statutory |
| REM-060 | D5; migration 0109 | migration, policy |
| REM-062 | migration 0110 | migration |
| REM-064 | migration 0111; process change | migration, process |
| REM-067 | D14; migration 0112; cron auth change | migration, auth |
| REM-068 | D13 | security headers |
| REM-070 | migration 0113 (CONCURRENTLY, non-transactional apply) | migration |
| REM-071 | migration 0114 | migration |
| REM-075 | D14 (alert channel) | infrastructure |
| REM-076 | D15; dependency bot policy | repo |
| REM-077 | D14 (destination, schedule) | infrastructure |
| REM-078 | D14 (disposable project, secrets) | infrastructure |
| REM-082 | D16 | large refactor |
| REM-083 | final sign-off | closure |

## C. Planned migrations (reserved numbers)

| Number | Task | Content | Destructive? |
|---|---|---|---|
| 0099 | REM-011 | `payroll_locked_for` check in `transition_request` | No |
| 0100 | REM-013 | `handle_new_user` pending-only linking; unique index `lower(email)` | No (index may fail on duplicates; preflight required) |
| 0101 | REM-016 | unified last-admin guard | No |
| 0102 | REM-038 | F&F DELETE trigger fix; holiday guard; payslips bucket | No |
| 0103 | REM-041 | revoke browser writes; drop dead policies; revoke legacy EXECUTE; scope `role_permissions`; payslip-file helper; employees DELETE guard | Revokes privileges (reversible by GRANT) |
| 0104 | REM-044 | storage policies on `has_org_permission()` | Policy replacement |
| 0105 | REM-044 | `transition_request` authority via `can()` | Behaviour |
| 0106 | REM-045 | `VALIDATE CONSTRAINT` on 0065/0083/0089 constraints | Fails if invalid rows exist (preflight) |
| 0107 | REM-048 | `submit_leave_request` function | No |
| 0108 | REM-049 | `record_salary_revision` function | No |
| 0109 | REM-060 | `encashable` flag on leave codes/rules | No |
| 0110 | REM-062 | system actor in `audit_logs`; notification dedup key | Alters NOT NULL semantics via sentinel |
| 0111 | REM-064 | retention advisory lock; archive uniqueness; archive retention row | Unique index may fail on duplicates (preflight) |
| 0112 | REM-067 | hashed `cron_secrets`; host allow-list in `trigger_scheduled_route` | Requires token rotation |
| 0113 | REM-070 | FK indexes (`CONCURRENTLY`, outside kit transaction) | No |
| 0114 | REM-071 | pending-counts view/RPC | No |

No planned migration drops a table or column. Any agent proposal to do so is a new approval item.

## D. Items agents cannot complete

Production configuration (`app_base_url`, `cron_secrets` rotation, Supabase Auth settings for D8/DB-02), statutory figures (D6, D7), policy choices (D1, D2, D5), backup destination and schedule, nightly project provisioning, CI token scope, LICENSE, acceptance of the two deferrals (SRV-11 integer paise, FE-40 direct uploads) and the one won't-fix (HYG-10 git history).
