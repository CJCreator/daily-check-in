# REM-006 Authority map: TS and SQL authority checks and the admin vs hr_admin split

Task: REM-006 (architecture-debt, Batch 0, Investigate). Findings: SRV-13, SRV-14, DB-13, DB-29.
Decision input: D1 (provisional, option (a)) in `docs/remediation-plan/HUMAN_APPROVALS_REQUIRED.md`.
Dependency: REM-001 (owner decision pack). D1 is not yet owner-approved.
Code state: HEAD `4755274` (`rem/0/REM-006`). `src/` and `drizzle/` are byte-identical to `rem/integration-0`.
No code, migration, or test was changed. Appendix A is generated from `src/` at this commit.

## 0. Summary

1. **New, high: `admin` can publish payroll in the database, but the TS matrix denies it.** Migration 0082 inserts `('admin','payroll.publish','org')` (0082:17-19). `ROLE_PERMISSIONS.admin` in `src/lib/permissions.ts:129-135` does not include it. The publish server gate `publishPayrollRun` calls `requirePermission(..., "payroll.publish")` (`src/lib/payroll.functions.ts:1773-1776`), which calls `can()`, and the publish guard calls `has_org_permission('payroll.publish')` (0082:70-71). Both pass for a pure `admin`. D1 (a) says admin does not publish payroll. The permission-matrix test (`tests/unit/permissions-matrix.test.ts:57-60`) compares TS only with the 0068 seed, so it passes. This contradicts D1 (a) and must be decided before REM-016/REM-044.
2. **SRV-13 confirmed.** Two authority models run side by side. TS checks use the static matrix (`permissions.ts`) through `holdsAtLeast`/`roleGrantsAtLeast`. SQL checks use `role_permissions` through `can()`/`has_org_permission()`. Some TS server code reads raw role names instead: `bulk-salaries.functions.ts:77-79` and `fnf.functions.ts:59-63`. Both ignore catalogue changes.
3. **SRV-14 confirmed as latent.** Five unscoped `hasPermission` calls exist: `employee.functions.ts:810, 901, 1037`, `payroll.functions.ts:1956`, `onboarding.server.ts:58`. They are safe today only because `people.edit` and `salary.view` are granted at org scope alone (`permissions.ts:107,118`; 0068 seeds). `can(p, NULL)` returns true for any scope, including `team` and `managed` (0068:153-180).
4. **DB-13 confirmed.** Live SQL objects that test `hr_admin` directly: payslip storage writes (0010:25-40), branding storage writes (0045:29-41), `can_access_payslip_file` (0042:122), `can_manage_team` (0007:8), three HR-only trigger guards (0037:53, 0044:32, 0077:85), `notify_first_login` (0005:41), and the last-HR-admin trigger (0020:26-65). `admin` is excluded from all storage policies.
5. **DB-29 confirmed.** Leave and regularization approval (`transition_request`, `can_act_on_chain`, `stage_has_approver`, `transition_cancellation`) matches roles by name. Reimbursement approval (`transition_reimbursement`) uses `can()` (0096:324), so the contrast the finding describes is accurate.
6. **Last-holder floor is inconsistent.** The `admin` floor is enforced by RPC `revoke_role_guarded` (0098:43-60) using the full active definition. The `hr_admin` floor is enforced only by trigger `guard_last_hr_admin` (0020), which counts `e.active = true` only. The TS core treats the `hr_admin` floor as a warning (`role-grants.ts:160-161`), not a block. `setEmployeeRole`'s removal path passes `Infinity` (`employee.functions.ts:398`).

## 1. Method and limits

- **TS sites.** Grep over `src/` for `holdsAtLeast(`, `roleGrantsAtLeast(`, `hasRole(`, `has_role`, `user_roles`, `'hr_admin'`/`"hr_admin"`, `hasPermission(`, `requirePermission(`, `requireOrgPermission(`, `hasOrgPermission(`. The complete list is Appendix A. Excluded: `src/integrations/supabase/types.ts` (generated).
- **SQL objects.** Latest definition per object across `drizzle/migrations/0000`-`0098`. A script tracked `CREATE`/`DROP` and kept the latest definition with an authority token. Stale hits were removed by hand (for example, the 0019 `fnf_*_hr_manage` policies were replaced by 0074 `has_org_permission`, and `is_admin()` was dropped in 0075:10). Every row in Section 3 was checked against its source.
- **Not done.** No database was run. No production or hosted database was touched. Runtime behavior (for example, the admin publish path) is static evidence, not an executed test.
- **Tests run (read-only).** `bun test` on `permissions-matrix`, `no-inline-role-checks`, `permissions-holds-at-least`: 20 pass, 0 fail.

## 2. Authority models in use

| Model | Where it lives | Used by | Notes |
|---|---|---|---|
| A. TS static matrix | `src/lib/permissions.ts:76-136` (`ROLE_PERMISSIONS`) | `holdsAtLeast`, `roleGrantsAtLeast`, `widestScope`; UI; several TS server checks | Drift is tested only against 0068, not against later migrations. |
| B. SQL catalogue | `public.role_permissions` (seed 0068:79+, plus 0082:17-19) | `can()` (0068:153), `has_org_permission()` (0074:4), `can_view_employee` (0074:27), RLS policies, `transition_request` HR path (0086:182), `transition_reimbursement` (0096:319-324), `publish_payroll_run` guard (0082:70) | Writable only by the service role. `authenticated` has SELECT only (0068:35-38). |
| C. Raw role names, TS | `user_roles` reads and `.eq("role", "hr_admin")` | Recipient pools, escalation, a few authority gates (Section 4) | Bypass A and B. |
| D. Raw role names, SQL | `has_role(uid,'hr_admin'|'manager'|'team_lead')` in triggers, storage policies, approval helpers | Section 3 | Bypass B. `has_role` itself applies the active/archived gate (0042:10-20). |

The catalogue in B is the one the database enforces. A and C decide what the UI shows and what some server code does. A UI-only match that differs from B is a UX error. A server match that differs from B is an authority error.

## 3. SQL authority objects (live, verified)

The "Replacement" column assumes D1 (a). The `Admin under (a)` column states what the replacement must give `admin`.

| # | Object | Migration:line | Check today | Replacement | Admin under (a) |
|---|---|---|---|---|---|
| S1 | `storage.objects` "payslips writable by hr admin" (INSERT) | 0010:25-29 | `has_role(uid,'hr_admin')` | `has_org_permission('payroll.publish')` (or a new `payslip.manage` key, owner choice) | No |
| S2 | "payslips updatable by hr admin" (UPDATE) | 0010:30-34 | `has_role(uid,'hr_admin')` | same as S1 | No |
| S3 | "payslips deletable by hr admin" (DELETE) | 0010:36-40 | `has_role(uid,'hr_admin')` | same as S1 | No |
| S4 | `storage.objects` "branding images writable/updatable/deletable by hr admin" | 0045:29-43 | `has_role(uid,'hr_admin')` | `has_org_permission('settings.manage')` (admin holds it, `permissions.ts:132`) | Yes, if owner confirms "storage extended to admin" means branding (see Q2) |
| S5 | `can_access_payslip_file(uid, name)`, read path | 0042:110-122 (used by 0017:45-49) | `has_role(_user_id,'hr_admin')` returns true | `has_org_permission('payroll.publish')` on `auth.uid()`, or the SQL equivalent with the same `_user_id` semantics | No |
| S6 | `can_manage_team(team)` | 0007:2-8 | `has_role(auth.uid(),'hr_admin') OR manager_teams membership` | Replace the first term with `has_org_permission('people.view')` (org-scope `people.view`, the same test `can()` applies for HR). Feeds `can()` managed scope. | No change in behavior for HR; admin stays excluded |
| S7 | `enforce_team_lead_hr_only` (trigger) | 0037:41-55 | `NOT has_role(auth.uid(),'hr_admin')` | `NOT has_org_permission('teams.manage')` | No |
| S8 | `enforce_work_session_clock` (trigger) | 0044:19-32 | `has_role(auth.uid(),'hr_admin') OR can_manage_team(...)` | `has_org_permission('worktime.edit')` OR `can_manage_team` | No |
| S9 | `enforce_attendance_self_punch` (trigger) | 0077:65-85 | `has_role(auth.uid(),'hr_admin')` | `has_org_permission('attendance.correct')` (org grant, `permissions.ts:102`) | No |
| S10 | `is_team_lead_of(team)` | 0067:12-19 | `has_role(auth.uid(),'team_lead')` | Keep role-name test, or scope through `role_permissions` rows for `request.approve`/`people.view` at `team` scope. Owner design choice. | n/a |
| S11 | `notify_first_login` (recipient selection) | 0005:29-41 | `user_roles.role = 'hr_admin'` | Recipient pool: `role_permissions` where `permission_key='people.edit' AND scope='org'` (the pattern in `documents.server.ts:234-242`) | No (matches D1 (a)) |
| S12 | `guard_last_hr_admin` trigger on `user_roles` (UPDATE/DELETE) | 0020:26-65; trigger 0020:62-65 | Blocks when OLD.role='hr_admin' and no other `e.active=true` hr_admin remains | Unify with S13 under REM-016 (0101). Count "active" with the same definition as TS `isEmployeeActive` (`role-grants.ts:59`). | Must cover admin too (D1 (a)) |
| S13 | `revoke_role_guarded(uid, role)` RPC | 0098:22-75 (admin floor 43-60) | Floor applies only when `_role='admin'`; no hr_admin floor here | Same unified guard as S12. Keep the advisory lock. | Yes |
| S14 | `stage_has_approver(role, owner)` | 0077:116-150 (hr branch 131-136) | HR pool: `user_roles.role='hr_admin'` plus `has_role` | Pool = users with `has_org_permission`-equivalent grant of `request.approve`. Under (a) this is hr_admin only, so the result is unchanged. | No (matches DB-13 expectation) |
| S15 | `can_act_on_chain(chain, owner, actor, uid)` | 0083:62-100 (manager check 91, team lead check 95) | `has_role(uid,'manager')` and `is_team_lead_of` | Use `can('request.approve', owner)` with stage-role match (the `transition_reimbursement` pattern). | n/a |
| S16 | `transition_request` (approve path) | 0086:41-240 (HR override 182; manager/team-lead path 207-208; actor role CASE 219-221; stage pool 141) | HR via `has_org_permission` (good); manager and team lead via `has_role` and `manager_teams` | Keep HR path. Replace manager path with `can('request.approve', owner)` plus `manager_teams`/`lead_employee_id` scope match. Replace CASE with the matched catalogue role. | n/a (admin has no `request.approve`) |
| S17 | `transition_cancellation` | 0083:103-190 (CASE 180-183; calls `can_act_on_chain` 175) | Same as S15/S16 | Same as S15/S16 | n/a |
| S18 | `transition_reimbursement` | 0096:252-335 (`can()` 324; CASE 329-332) | Uses `can()` (good). CASE is only the audit actor role. | Keep. Audit CASE can stay (it does not decide authority). | n/a |
| S19 | `publish_payroll_run` guard and `finalize` guard | 0082:53 (`payroll.run`), 0082:70 (`payroll.publish`) | `has_org_permission` (good) | Keep. **Dependent on the admin row in 0082:17-19.** | See D1 conflict below |
| S20 | Payroll publish grant for admin | 0082:17-19 | `role_permissions('admin','payroll.publish','org')` | Remove under D1 (a), or record D1 (b). Owner decision. | Currently yes. Conflicts with D1 (a). |
| S21 | RLS: `chain stages readable by scoped roles` | 0074:53-60 (57-58 role names) | `has_org_permission('policies.manage') OR has_role('manager') OR has_role('team_lead') OR ...` | Replace role-name terms with `can('request.approve', ...)` read scope. Read-only, so low risk. | n/a |
| S22 | RLS: `chains readable by scoped roles` | 0074:75-82 (79-80) | Same pattern as S21 | Same | n/a |
| S23 | RLS: `leave rules readable by scoped roles` | 0074:222-229 (226-227) | Same pattern as S21 | Same | n/a |
| S24 | `user_roles` SELECT/ALL policies | 0074:365-375 | `has_org_permission('roles.assign')` (good; the name "hr_admin" in the policy title is stale) | Keep. Rename the stale title in REM-043 scope. | Yes via `roles.assign` |

Superseded and no longer authority (not counted): 0019 `fnf_*_hr_manage` (replaced 0074:167-187); 0029 `audit_logs readable by hr_admin` (replaced 0074:94); 0075 dropped `is_admin()` (0075:10; 0054:11-13 defined it as `has_role(uid,'hr_admin')`, so the name was misleading).

**Correction to DB-13 line references.** The finding cites `0077 80,129-135`. The live lines are `0077:85` (self-punch trigger) and `0077:131-136` (stage approver). The finding cites `0042 122`, which is correct.

## 4. TS server-side authority decisions (raw role or matrix decides an action)

These decide whether an action runs or who is notified or assigned. UI-only sites are in Appendix A and are not repeated here.

| # | File:line | Decision | Current check | Replacement |
|---|---|---|---|---|
| T1 | `src/lib/bulk-salaries.functions.ts:22-29` (salaryScope; RPC 77-79) | Base salary upload gate | `rpc('has_role', hr_admin)` through the user client | `hasOrgPermission(supabase,'salary.edit')` |
| T2 | `src/lib/fnf.functions.ts:51-64` (`verifyHrOrSelf`; reads 59-63) | Separation document access | Service-role `user_roles` read, `r.role === "hr_admin"` | `hasOrgPermission(context.supabase,'fnf.settle')`, then self-check |
| T3 | `src/lib/employee.functions.ts:805-817` (resend invitation; `hasPermission` 810, `roleGrantsAtLeast` 811) | Invitation resend gate | Unscoped `people.edit` (org-only today) and manager `people.onboard` | `hasOrgPermission('people.edit')`, or `can('people.onboard', target)` for managers |
| T4 | `src/lib/employee.functions.ts:897-906` (`hasPermission` 901, manager 902) | Same family as T3 | Same as T3 | Same as T3 |
| T5 | `src/lib/employee.functions.ts:1032-1050` (`hasPermission` 1037, salary history) | Salary history read | Unscoped `salary.view` (SRV-14) | `can('salary.view', employeeId)`, or `hasOrgPermission('salary.view')` for the HR branch |
| T6 | `src/lib/payroll.functions.ts:1956` (payslip read, `hasPermission` unscoped) | Payslip read | SRV-14 (cited as 1951) | `can('salary.view', payslip.employee_id)` |
| T7 | `src/lib/onboarding.server.ts:58` (`loadScope`, `hasPermission` unscoped `people.edit`) | Onboarding scope | SRV-14 | `hasOrgPermission('people.edit')` |
| T8 | `src/lib/onboarding.server.ts:90` and `:103` | HR role grant during onboarding | `hasOrgPermission('roles.assign')` (good); `role === 'hr_admin'` gate | Keep; the `roles.assign` gate is correct |
| T9 | `src/lib/role-grants.ts:40-47` (`PRIVILEGED_ROLES`, `reasonRequired`) | Reason required and `roles.assign` for HR and Admin | Role list | Keep (policy, not authorization) |
| T10 | `src/lib/role-grants.ts:153-156` and `:160-161` | Admin floor = block; HR floor = warning | `lastActiveHolder` (168-175) | Make the HR floor a block, matching S12 (REM-016). Keep the warning for UI. |
| T11 | `src/lib/role-grants.server.ts:136-152`, `:312` | Revoke path; `needsCount` for admin and hr_admin | Calls `revoke_role_guarded` (S13) for both roles | Keep; the DB must enforce both floors (S12/S13). |
| T12 | `src/lib/employee.functions.ts:329-343` and `:398` | `assertRoleRemovable` with `activeHrAdminCount = Infinity` | HR floor disabled here | Delete the dead HR-floor branch, or pass the real count. Covered by T10/S12. |
| T13 | `src/lib/approval-authority.ts:34-92` (`stageApprovalScope` case at 34; `stageRoleMatchesActor`, `isStepInForStage`, `canActorActOnStage`) | Stage approval in the TS UI and TS server | Matrix via `roleGrantsAtLeast`/`holdsAtLeast` at lines 50, 55, 69, 83, 92 | Keep for UI. The server path must match S16. Add a parity test. |
| T14 | `src/lib/approval-authority.server.ts:22`, `:33`, `:41` | Topology loader decides which team rows to read | Matrix | Keep; parity with S16 required. |
| T15 | `src/lib/approval.ts:60-61` (`isFinalizingRole`), `:211`, `:229` | Finalizing role and fallback to `hr_admin` stage | Matrix | Keep for UI; parity with S16 required. |
| T16 | `src/lib/leave-approval.server.ts:141` and `:208` | Forced HR resolution; HR fallback pool | `holdsAtLeast(request.approve, org)`; `usersWithRole('hr_admin')` | Pool and gate via `hasOrgPermission('request.approve')` (matches S16 HR path) |
| T17 | `src/lib/approvals.functions.ts:44-47`, `:73-82`, `:438-448`, `:932-934` | Actor naming, HR escalation pool, HR names in timeline | Raw `hr_admin` lists | Pool via catalogue (S14 pattern). Naming is not authority. |
| T18 | `src/lib/chain-flow.server.ts:151`, `:275`, `:337-345` | HR stage has no active approver → owner review; escalation pool | `stage.approver_role === "hr_admin"`; `usersWithRole('hr_admin')`; raw `user_roles` read | Pool via catalogue (S14 pattern) |
| T19 | `src/lib/notify.server.ts:178-195`, `:265` | Who receives an approval notice | `usersWithRole('hr_admin')` | Pool via catalogue (S14 pattern). Under D1 (a) result unchanged. |
| T20 | `src/lib/regularization.functions.ts:91`; `src/lib/reimbursements.server.ts:115` | Who is notified | `usersWithRole('hr_admin')` | Same as T19 |
| T21 | `src/lib/offboarding.server.ts:101-106` (`notifyHr`) | Who is notified about moved employees | Raw `user_roles` read, `eq('role','hr_admin')` | Same as T19 |
| T22 | `src/lib/cron-job.server.ts:76-88` | Cron failure alert recipients | Raw `hr_admin` read | Same as T19 |
| T23 | `src/lib/bulk-onboarding.functions.ts:57-62` and `:423` | HR users used to check HR assignment | Raw `user_roles` read | Pool via catalogue; keep `assertAllowed` on `roles.assign` |
| T24 | `src/lib/go-live.functions.ts:23-26`, `:142`, `:269-290` | Readiness counts of confirmers and elevated roles | `PAYROLL_CONFIRM_PERMISSIONS` (`payroll.publish`, `fnf.settle`); raw `user_roles` | Count from the catalogue. **With S20 kept, the count includes admins; with S20 removed it does not.** |
| T25 | `src/lib/override-rules.ts:66-75` | Tags a non-HR override | `holdsAtLeast(people.edit, org)` | Keep (matrix equals catalogue for people.edit) |
| T26 | `src/lib/attendance-correction.server.ts:14-50`; `src/lib/attendance-correction.ts:15-35` | Correction authority | `roleGrantsAtLeast` and `holdsAtLeast` mirror SQL `can_edit_attendance` (0071) | Replace with `can('attendance.correct', target)` on the server; keep the matrix only for UI |
| T27 | `src/lib/data.ts:425` (`isHrAdmin` via `holdsAtLeast(people.edit, org)`), `:105-123` (roles read), `:211` | Client-side HR gate and roles fetch | Matrix; raw read for roles | UI-only. Note that `isHrAdmin` is a name that describes the permission. |
| T28 | `src/lib/worktime.functions.ts:30-45`; `src/lib/database-health.functions.ts:398-434` | Roles for worktime; health probe that calls `has_role('hr_admin')` | Raw role read; RPC probe | Keep the probe; update it to `has_org_permission` once S5-S9 move |

## 5. Admin vs hr_admin capability matrix (D1 option (a))

Source: `permissions.ts:76-136` (TS) and 0068:79-127 plus the 0082:17-19 row (DB). Only rows that differ or need a decision are shown. Other org permissions are `hr_admin` only.

| Capability (permission key) | hr_admin (TS / DB) | admin (TS) | admin (DB) | D1 (a) expectation | Status |
|---|---|---|---|---|---|
| announcements.send | org / org | org | org | Admin | Consistent |
| roles.assign | org / org | org | org | Admin | Consistent (floor gap, S12/S13) |
| settings.manage | org / org | org | org | Admin | Consistent |
| system.health | org / org | org | org | Admin | Consistent |
| audit.view | org / org | org | org | Admin | Consistent |
| payroll.publish | org / org | **absent** | **org (0082:17-19)** | HR only | **Conflict. Decide (Q1).** |
| payroll.run, salary.*, fnf.settle, people.edit/onboard/offboard, teams.manage, leave.balance.adjust, policies.manage, documents.manage, letters.issue, reports.hr, statutory.export, worktime.edit, attendance.correct, request.approve (org), people.view (org), assets.manage | org | absent | absent | HR only | Consistent |
| Storage: payslip PDF write/delete (S1-S3) | hr_admin via role | none | none | HR only | Consistent today; replace with a permission (see Q2) |
| Storage: branding write (S4) | hr_admin via role | none | none | Q2 | Open. Under (a) admin holds `settings.manage`, so branding could follow it. |
| Last-admin floor (S12/S13) | trigger only (active-only count) | RPC only (full count) | RPC only | Both, one definition | **Gap.** Unify (REM-016). |

**Permission additions.** No new `PERMISSIONS` key is required for option (a). If the owner wants a separate payslip-file key, `payslip.manage` would need a catalogue row, a TS entry, and a migration. That is a catalogue change, so it should go through the matrix test.

## 6. Findings mapped to evidence

- **SRV-13 (Architecture/Security, P2, M): confirmed.** Evidence: Section 2 (models A, B, C, D); T1, T2, T13-T24; S1-S9. Recommendation holds: route checks through `can()`/`has_org_permission()`, and keep the TS matrix only for UI or generate it from the DB. Correction: `src/lib/bulk-salaries.functions.ts:77` is correct; `src/lib/fnf.functions.ts:63-66` is correct for the `hr_admin` test.
- **SRV-14 (Security, P3, S): confirmed, latent.** Evidence: T3-T7 (five unscoped `hasPermission` sites). Correction: `payroll.functions.ts:1951` is `:1956`; `employee.functions.ts:803` is `:810`.
- **DB-13 (Security/Architecture, P2, M): confirmed.** Evidence: S1-S9, S12-S13. The 0077 line references are corrected in Section 3. Note also S20: the DB grants admin `payroll.publish`, which the finding did not mention.
- **DB-29 (Architecture, P3, M): confirmed.** Evidence: S14-S18. The `transition_reimbursement` contrast holds (S18). The HR override path already uses `has_org_permission` (S16).

## 7. Open decisions and questions for the owner

- **Q1 (blocks D1 (a)).** `admin` is granted `payroll.publish` at org scope by 0082:17-19, and the publish server gate and guard both pass for `admin` (`payroll.functions.ts:1773`; 0082:70-71). D1 (a) lists "publishes payroll" as an HR capability. Options: (i) remove the 0082 row under REM-016/REM-044 (matches D1 (a)); (ii) keep it and record D1 (b). Until decided, the TS matrix and the DB disagree.
- **Q2 ("storage extended to admin").** D1 (a) says "storage and last-admin guards extended to admin". Read literally, this gives admin payslip PDF access, which D1 (a) otherwise excludes. A reading consistent with (a) is: branding storage writes follow `settings.manage` (which admin holds), and payslip storage stays HR (`payroll.publish` or a new key). The owner must confirm this reading.
- **Q3.** Should `admin` count as an HR-stage approver (DB-13's "not counted" issue)? Under (a), no. The approval pool stays `hr_admin`.
- **Q4.** `is_team_lead_of` and `can_manage_team` still hard-code role names (S6, S10). Confirm whether team-scope grants should be catalogue-driven now or in a later batch.

## 8. Acceptance check against the spec

- Table of every `holdsAtLeast`/`roleGrantsAtLeast`/`has_role`/`user_roles.role` site with replacement: Section 4 (server sites T1-T28) and Appendix A (every TS site, generated). The replacement for UI-only sites is a parity rule in Section 2: keep the matrix for UI only after it is tested against the effective catalogue. Gap: the matrix test does not yet include 0082 (see Section 0.1).
- Table of SQL objects using `has_role('hr_admin')` with replacement: Section 3, S1-S9, S12-S14. Scope: live objects only, as verified in Section 1.
- Permission additions: Section 5. None required for (a); one optional key (`payslip.manage`).

## 9. Remaining risks

- The 0082 admin payroll grant (Q1) is a live authority gap until decided.
- The matrix test (`tests/unit/permissions-matrix.test.ts:57-60`) compares TS to 0068 only. It should compare against the effective catalogue (0068 + 0082 + every later `role_permissions` change). Without that, drift like Q1 passes silently.
- The HR floor is a warning in TS and a trigger with a different "active" rule in SQL (S12 vs `role-grants.ts:59`). A role can be considered "last holder" in one place and not the other.
- Service-role reads (`admin()` clients) decide authority in `fnf.functions.ts:59-63` and in role-grants. These bypass RLS and rely on hand-written checks.

## Appendix A. TS authority-related sites (generated)

Generated at commit time from `src/` with the pattern listed in Section 1. Excludes `src/integrations/supabase/types.ts`. Classification of each line is in Section 4 for server sites. Every other line is UI, data display, or a helper definition, and follows the parity rule in Section 2.

```
src/components/EmployeeProfileDialog.tsx:135: const isHr = holdsAtLeast(me?.roles ?? [], "people.edit", "org");
src/components/EmployeeProfileDialog.tsx:136: const isManager = roleGrantsAtLeast(
src/components/CommandPalette.tsx:66: const isHr = holdsAtLeast(roles, "people.edit", "org");
src/components/home/TeamBlock.tsx:85: const canMarkForOthers = holdsAtLeast(roles, "attendance.correct", "team");
src/components/home/TeamBlock.tsx:87: holdsAtLeast(roles, "attendance.correct", "org") ||
src/components/home/TeamBlock.tsx:88: holdsAtLeast(roles, "request.approve", "org");
src/components/home/CockpitHome.tsx:131: const isApprover = holdsAtLeast(roles, "request.approve", "team");
src/components/AppShell.tsx:134: holdsAtLeast(roles, "request.approve", "team") || skipLevelOverride;
src/components/AppShell.tsx:136: const isHr = holdsAtLeast(roles, "people.edit", "org");
src/components/AppShell.tsx:138: roleGrantsAtLeast(roles, "manager", "request.approve", "managed") ||
src/components/AppShell.tsx:139: roleGrantsAtLeast(roles, "team_lead", "request.approve", "team");
src/features/employees/EmployeesTable.tsx:231: const checked = hasRole(roles, r);
src/features/employees/EmployeesTable.tsx:234: r === "hr_admin" &&
src/features/access/RoleChangeDialog.tsx:60: (p) => p.eligible && hasRole(p.roles, role),
src/features/access/RoleChangeDialog.tsx:71: targetHoldsRole: hasRole(target.roles, role),
src/features/access/PeopleRolesPanel.tsx:25: return role === "employee" || hasRole(p.roles, role);
src/features/access/PeopleRolesPanel.tsx:30: (r) => r !== "employee" && hasRole(p.roles, r),
src/features/approvals/hooks/useApprovalsData.ts:52: const canApproveCompOff = holdsAtLeast(
src/features/approvals/hooks/useApprovalsData.ts:271: const isHr = holdsAtLeast(roles, "request.approve", "org");
src/features/work-hours/HrWorkHoursDashboard.tsx:86: const isHr = holdsAtLeast(me?.roles ?? [], "worktime.view", "org");
src/features/work-hours/HrWorkHoursDashboard.tsx:87: const isManager = roleGrantsAtLeast(
src/features/settings/DisplayAliasesTab.tsx:63: value={profileDraft.display_aliases?.["hr_admin"] ?? ""}
src/lib/salary-rules.functions.ts:197: await requirePermission(
src/lib/salary-rules.functions.ts:254: await requirePermission(
src/lib/salary-rules.functions.ts:300: await requirePermission(
src/lib/stage-view.ts:35:function hasRole(people: StagePeople, userId: string | null, role: Role) {
src/lib/stage-view.ts:54: if (stage.approver_role === "hr_admin") {
src/lib/stage-view.ts:56: .filter((e) => e.active && hasRole(people, e.user_id, "hr_admin"))
src/lib/hr-reports.functions.ts:39: await requireOrgPermission(db, "reports.hr", HR_REPORTS_DENIED);
src/lib/codes.functions.ts:45: await requirePermission(
src/lib/codes.functions.ts:228: await requirePermission(
src/lib/codes.functions.ts:290: await requirePermission(
src/lib/offboarding.server.ts:101: .from("user_roles")
src/lib/offboarding.server.ts:103: .eq("role", "hr_admin");
src/lib/regularization.functions.ts:91: approverIds = await usersWithRole(db, "hr_admin");
src/lib/chain-flow.server.ts:151: if (stage.approver_role === "hr_admin") {
src/lib/chain-flow.server.ts:275: const hrUserIds = await usersWithRole(db, "hr_admin");
src/lib/chain-flow.server.ts:337: actor_role: "hr_admin",
src/lib/chain-flow.server.ts:343: .from("user_roles")
src/lib/chain-flow.server.ts:345: .eq("role", "hr_admin");
src/lib/documents.server.ts:239: .from("user_roles")
src/lib/chains.functions.ts:26:const APPROVER_ROLES: Role[] = ["team_lead", "manager", "hr_admin"];
src/lib/chains.functions.ts:43: await requirePermission(
src/lib/chains.functions.ts:103: await requirePermission(
src/lib/chains.functions.ts:258: await requirePermission(
src/lib/payroll-reports.functions.ts:55: await requirePermission(
src/lib/payroll-reports.functions.ts:118: await requirePermission(
src/lib/payroll-reports.functions.ts:202: await requirePermission(
src/lib/payroll-reports.functions.ts:289: await requirePermission(
src/lib/payroll-reports.functions.ts:360: await requirePermission(
src/lib/employee.functions.ts:154: await requirePermission(
src/lib/employee.functions.ts:262: ["employee", "team_lead", "manager", "hr_admin", "admin"],
src/lib/employee.functions.ts:287: .from("user_roles")
src/lib/employee.functions.ts:340: if (role === "hr_admin" && activeHrAdminCount <= 1) {
src/lib/employee.functions.ts:393: .from("user_roles")
src/lib/employee.functions.ts:431: await requirePermission(
src/lib/employee.functions.ts:481: // employee with no user_id yet has no user_roles row to grant.
src/lib/employee.functions.ts:560: await requirePermission(
src/lib/employee.functions.ts:629: await requirePermission(
src/lib/employee.functions.ts:689: await requirePermission(
src/lib/employee.functions.ts:737: await requirePermission(
src/lib/employee.functions.ts:806: .from("user_roles")
src/lib/employee.functions.ts:810: const isHr = await hasPermission(supabase, "people.edit");
src/lib/employee.functions.ts:811: const isManager = roleGrantsAtLeast(
src/lib/employee.functions.ts:897: .from("user_roles")
src/lib/employee.functions.ts:901: const isHr = await hasPermission(supabase, "people.edit");
src/lib/employee.functions.ts:902: const isManager = roleGrantsAtLeast(
src/lib/employee.functions.ts:966: await requirePermission(
src/lib/employee.functions.ts:1037: const isHr = await hasPermission(supabase, "salary.view");
src/lib/employee.functions.ts:1077: await requirePermission(
src/lib/shift.functions.ts:67: (await hasOrgPermission(supabase, "people.edit")) ||
src/lib/shift.functions.ts:68: (await hasOrgPermission(supabase, "policies.manage"));
src/lib/company.functions.ts:48: await requirePermission(
src/lib/company.functions.ts:140: await requirePermission(
src/lib/company.functions.ts:195: await requirePermission(
src/lib/company.functions.ts:308: await requirePermission(
src/lib/authz.server.ts:28:export async function requirePermission(
src/lib/authz.server.ts:42:export async function hasPermission(
src/lib/authz.server.ts:58:export async function requireOrgPermission(
src/lib/authz.server.ts:70:export async function hasOrgPermission(
src/lib/onboarding-checklist.functions.ts:95: await requirePermission(context.supabase, "people.view", VIEW_DENIED);
src/lib/onboarding-checklist.functions.ts:96: const canManage = await hasOrgPermission(context.supabase, "people.edit");
src/lib/onboarding-checklist.functions.ts:154: const isHr = await hasOrgPermission(context.supabase, "people.edit");
src/lib/onboarding-checklist.functions.ts:169: (await hasPermission(
src/lib/onboarding-checklist.functions.ts:210: await requirePermission(context.supabase, "people.view", VIEW_DENIED);
src/lib/onboarding-checklist.functions.ts:211: const canManage = await hasOrgPermission(context.supabase, "people.edit");
src/lib/onboarding-checklist.functions.ts:245: await requireOrgPermission(context.supabase, "people.edit", MANAGE_DENIED);
src/lib/onboarding-checklist.functions.ts:290: const canEdit = await hasOrgPermission(
src/lib/onboarding-checklist.functions.ts:296: !(await hasOrgPermission(context.supabase, "people.edit"))
src/lib/onboarding-checklist.functions.ts:317: await requireOrgPermission(
src/lib/notify.server.ts:178: .from("user_roles")
src/lib/notify.server.ts:194: if (approverRole === "hr_admin") {
src/lib/notify.server.ts:195: approverIds = await usersWithRole(db, "hr_admin");
src/lib/notify.server.ts:265: const hr = await usersWithRole(db, "hr_admin");
src/lib/go-live.functions.ts:142: "user_roles",
src/lib/go-live.functions.ts:413: await requireOrgPermission(context.supabase, "system.health", DENIED);
src/lib/home-team.ts:57: holdsAtLeast(roles, "request.approve", "team") ||
src/lib/home-team.ts:58: holdsAtLeast(roles, "attendance.correct", "team")
src/lib/cron-job.server.ts:76: from: (table: "user_roles") => {
src/lib/cron-job.server.ts:80: value: "hr_admin",
src/lib/cron-job.server.ts:86: .from("user_roles")
src/lib/cron-job.server.ts:88: .eq("role", "hr_admin");
src/lib/policy-tabs.ts:34: return POLICY_TABS.filter((t) => holdsAtLeast(roles, t.permission, "org"));
src/lib/database-health.functions.ts:36: await requirePermission(
src/lib/database-health.functions.ts:398: // 4.1 has_role function
src/lib/database-health.functions.ts:400: const { data: hrCheck, error } = await adminDb.rpc("has_role", {
src/lib/database-health.functions.ts:402: _role: "hr_admin",
src/lib/database-health.functions.ts:406: id: "rpc_has_role",
src/lib/database-health.functions.ts:409: title: "Function has_role()",
src/lib/database-health.functions.ts:419: id: "rpc_has_role",
src/lib/database-health.functions.ts:422: title: "Function has_role()",
src/lib/database-health.functions.ts:426: details: `Function has_role() active (verified true for caller).`,
src/lib/database-health.functions.ts:431: id: "rpc_has_role",
src/lib/database-health.functions.ts:434: title: "Function has_role()",
src/lib/roles.ts:1:export type Role = "employee" | "team_lead" | "manager" | "hr_admin" | "admin";
src/lib/roles.ts:15: "hr_admin",
src/lib/roles.ts:37:export function hasRole(roles: RoleList, role: Role): boolean {
src/lib/roles.ts:47:const PRIMARY_ORDER: readonly Role[] = ["hr_admin", "manager", "team_lead"];
src/lib/roles.ts:51: return PRIMARY_ORDER.find((r) => hasRole(roles, r)) ?? null;
src/lib/onboarding.server.ts:11:export const ROLES: Role[] = ["employee", "team_lead", "manager", "hr_admin"];
src/lib/onboarding.server.ts:50: .from("user_roles")
src/lib/onboarding.server.ts:58: const isHr = await hasPermission(supabase, "people.edit");
src/lib/onboarding.server.ts:59: const isManager = roleGrantsAtLeast(
src/lib/onboarding.server.ts:90: ? await hasOrgPermission(supabase, "roles.assign")
src/lib/onboarding.server.ts:103: if (role === "hr_admin" && !scope.canAssignRoles) {
src/lib/onboarding.server.ts:313: .from("user_roles")
src/lib/onboarding.server.ts:332: entityType: "user_roles",
src/lib/access.functions.ts:3: * permission check, because `user_roles` and `audit_logs` are not readable by every viewer.
src/lib/access.functions.ts:33:const ROLE = z.enum(["employee", "team_lead", "manager", "hr_admin", "admin"], {
src/lib/access.functions.ts:49: keys.map((key) => hasOrgPermission(supabase, key)),
src/lib/access.functions.ts:111: .from("user_roles")
src/lib/access.functions.ts:205: await requireOrgPermission(
src/lib/access.functions.ts:212: .from("user_roles")
src/lib/access.functions.ts:311: await requireOrgPermission(
src/lib/nav.ts:210: roleGrantsAtLeast(roles, "team_lead", "request.approve", "team") ||
src/lib/nav.ts:211: roleGrantsAtLeast(roles, "manager", "request.approve", "managed") ||
src/lib/nav.ts:212: holdsAtLeast(roles, "request.approve", "org") ||
src/lib/nav.ts:230: const isHr = holdsAtLeast(roles, "people.edit", "org");
src/lib/nav.ts:231: const isManager = roleGrantsAtLeast(
src/lib/nav.ts:237: const isLead = roleGrantsAtLeast(
src/lib/nav.ts:259: if (holdsAtLeast(roles, "reports.hr", "org")) {
src/lib/nav.ts:262: if (holdsAtLeast(roles, "documents.manage", "org")) {
src/lib/nav.ts:265: if (holdsAtLeast(roles, "letters.issue", "org")) {
src/lib/nav.ts:294: if (holdsAtLeast(roles, "payroll.run", "org")) {
src/lib/nav.ts:403: return holdsAtLeast(roles, "payroll.run", "org");
src/lib/nav.ts:415: holdsAtLeast(roles, "roles.assign", "org") ||
src/lib/nav.ts:416: holdsAtLeast(roles, "teams.manage", "org")
src/lib/nav.ts:422: return holdsAtLeast(roles, "audit.view", "org");
src/lib/nav.ts:427: return holdsAtLeast(roles, "system.health", "org");
src/lib/nav.ts:432: return holdsAtLeast(roles, "reports.hr", "org");
src/lib/nav.ts:472: !holdsAtLeast(roles, "documents.manage", "org")
src/lib/nav.ts:479: !holdsAtLeast(roles, "policies.manage", "org")
src/lib/nav.ts:484: if (cleanPath === "/letters" && !holdsAtLeast(roles, "letters.issue", "org"))
src/lib/nav.ts:497: !holdsAtLeast(roles, "leave.balance.adjust", "org")
src/lib/nav.ts:510: const canOffboard = holdsAtLeast(roles, "people.offboard", "org");
src/lib/nav.ts:554: roleGrantsAtLeast(roles, "team_lead", "attendance.correct", "team") ||
src/lib/nav.ts:555: roleGrantsAtLeast(roles, "manager", "attendance.correct", "managed") ||
src/lib/nav.ts:556: holdsAtLeast(roles, "attendance.correct", "org")
src/lib/nav.ts:573: if (holdsAtLeast(roles, "teams.manage", "org")) return true;
src/lib/nav.ts:598: if (holdsAtLeast(roles, "attendance.correct", "org")) return true;
src/lib/nav.ts:603: roleGrantsAtLeast(roles, "team_lead", "attendance.correct", "team") &&
src/lib/nav.ts:611: roleGrantsAtLeast(roles, "manager", "attendance.correct", "managed") &&
src/lib/leave-balance.functions.ts:39: await requirePermission(
src/lib/leave-balance.functions.ts:83: await requirePermission(
src/lib/leave-approval.server.ts:141: if (!holdsAtLeast(actor.roles, "request.approve", "org")) {
src/lib/leave-approval.server.ts:208: if (stages.length === 0) return usersWithRole(db, "hr_admin");
src/lib/bulk-salaries.functions.ts:77: const { data: isHr } = await supabase.rpc("has_role", {
src/lib/bulk-salaries.functions.ts:79: _role: "hr_admin",
src/lib/role-grants.ts:40:const PRIVILEGED_ROLES: readonly Role[] = ["hr_admin", "admin"];
src/lib/role-grants.ts:160: if (targetRole === "hr_admin" && lastActiveHolder(input)) {
src/lib/attendance-correction.ts:21: roleGrantsAtLeast(roles, "team_lead", "attendance.correct", "team") ||
src/lib/attendance-correction.ts:22: roleGrantsAtLeast(roles, "manager", "attendance.correct", "managed") ||
src/lib/attendance-correction.ts:23: holdsAtLeast(roles, "attendance.correct", "org")
src/lib/attendance-correction.ts:32: if (holdsAtLeast(actor.roles, "attendance.correct", "org")) return true;
src/lib/retention.server.ts:47: .from("user_roles")
src/lib/onboarding.functions.ts:6:const ROLES = ["employee", "team_lead", "manager", "hr_admin"] as const;
src/lib/assets.functions.ts:86: await requirePermission(context.supabase, "assets.manage", NOT_ALLOWED);
src/lib/assets.functions.ts:122: await requirePermission(context.supabase, "assets.manage", NOT_ALLOWED);
src/lib/assets.functions.ts:202: await requirePermission(context.supabase, "assets.manage", NOT_ALLOWED);
src/lib/assets.functions.ts:231: await requirePermission(context.supabase, "assets.manage", NOT_ALLOWED);
src/lib/assets.functions.ts:264: await requirePermission(context.supabase, "assets.manage", NOT_ALLOWED);
src/lib/assets.functions.ts:303: await requirePermission(context.supabase, "assets.manage", NOT_ALLOWED);
src/lib/assets.functions.ts:342: await requirePermission(context.supabase, "assets.manage", NOT_ALLOWED);
src/lib/reimbursements.functions.ts:125: if (await hasPermission(context.supabase, "request.approve", id))
src/lib/reimbursements.functions.ts:143: (await hasOrgPermission(context.supabase, "payroll.run")) ||
src/lib/reimbursements.functions.ts:144: (await hasOrgPermission(context.supabase, "reports.hr"));
src/lib/reimbursements.functions.ts:190: await requirePermission(
src/lib/reimbursements.functions.ts:421: (await hasPermission(
src/lib/reimbursements.functions.ts:426: (await hasOrgPermission(context.supabase, "payroll.run")) ||
src/lib/reimbursements.functions.ts:427: (await hasOrgPermission(context.supabase, "reports.hr"));
src/lib/reimbursements.server.ts:115: const hr = await usersWithRole(db, "hr_admin");
src/lib/role-grants.server.ts:4: * `grantRole` and `revokeRole` are the one path for changing `user_roles`: the Roles & access screen
src/lib/role-grants.server.ts:74: ACCESS_PERMISSIONS.map((key) => hasOrgPermission(supabase, key)),
src/lib/role-grants.server.ts:136: .from("user_roles")
src/lib/role-grants.server.ts:146: .from("user_roles")
src/lib/role-grants.server.ts:152: .from("user_roles")
src/lib/role-grants.server.ts:213: .from("user_roles")
src/lib/role-grants.server.ts:274: entityType: "user_roles",
src/lib/role-grants.server.ts:312: const needsCount = role === "admin" || role === "hr_admin";
src/lib/role-grants.server.ts:369: entityType: "user_roles",
src/lib/balances-import.functions.ts:32: await requirePermission(context.supabase, "leave.balance.adjust", DENIED);
src/lib/balances-import.functions.ts:46: await requirePermission(context.supabase, "leave.balance.adjust", DENIED);
src/lib/balances-import.functions.ts:69: await requirePermission(context.supabase, "leave.balance.adjust", DENIED);
src/lib/balances-import.functions.ts:101: await requirePermission(context.supabase, "leave.balance.adjust", DENIED);
src/lib/approval-authority.ts:34: case "hr_admin":
src/lib/approval-authority.ts:49: ? hasRole(roles, role)
src/lib/approval-authority.ts:50: : roleGrantsAtLeast(roles, role, "request.approve", scope);
src/lib/approval-authority.ts:55: return holdsAtLeast(roles, "request.approve", "org");
src/lib/approval-authority.ts:69: roleGrantsAtLeast(roles, "manager", "request.approve", "managed") &&
src/lib/approval-authority.ts:83: roleGrantsAtLeast(actor.roles, "manager", "request.approve", "managed") &&
src/lib/approval-authority.ts:92: roleGrantsAtLeast(actor.roles, "team_lead", "request.approve", "team") &&
src/lib/tax.functions.ts:89: await requireOrgPermission(
src/lib/tax.functions.ts:214: const isHr = await hasOrgPermission(context.supabase, "salary.view");
src/lib/data.ts:87: roleGrantsAtLeast(roles, "manager", "people.view", "managed") ||
src/lib/data.ts:88: holdsAtLeast(roles, "people.view", "org")
src/lib/data.ts:105: supabase.from("user_roles").select("role").eq("user_id", user.id),
src/lib/data.ts:211: .from("user_roles")
src/lib/data.ts:425: return holdsAtLeast(roles, "people.edit", "org");
src/lib/documents.functions.ts:135: await requireOrgPermission(
src/lib/documents.functions.ts:153: await requireOrgPermission(
src/lib/documents.functions.ts:177: await requireOrgPermission(
src/lib/documents.functions.ts:204: await requireOrgPermission(
src/lib/documents.functions.ts:250: await requireOrgPermission(
src/lib/documents.functions.ts:291: if (!(await hasOrgPermission(context.supabase, "documents.manage")))
src/lib/approvals.functions.ts:44: return role === "hr_admin"
src/lib/approvals.functions.ts:73: supabase.from("user_roles").select("role").eq("user_id", userId),
src/lib/approvals.functions.ts:438: actor_role: "hr_admin" as const,
src/lib/approvals.functions.ts:446: .from("user_roles")
src/lib/approvals.functions.ts:448: .eq("role", "hr_admin");
src/lib/approvals.functions.ts:660: await requireOrgPermission(
src/lib/approvals.functions.ts:803: await requireOrgPermission(
src/lib/approvals.functions.ts:932: .from("user_roles")
src/lib/approvals.functions.ts:934: .eq("role", "hr_admin");
src/lib/approvals.functions.ts:947: isOwner || (await hasOrgPermission(supabase, "people.view"));
src/lib/fnf.functions.ts:59: .from("user_roles")
src/lib/fnf.functions.ts:63: (r) => r.role === "hr_admin",
src/lib/fnf.functions.ts:159: await requirePermission(
src/lib/fnf.functions.ts:207: await requirePermission(
src/lib/fnf.functions.ts:235: await requirePermission(
src/lib/fnf.functions.ts:275: await requirePermission(
src/lib/fnf.functions.ts:321: await requirePermission(
src/lib/fnf.functions.ts:347: await requirePermission(
src/lib/fnf.functions.ts:410: await requirePermission(
src/lib/fnf.functions.ts:543: await requirePermission(
src/lib/fnf.functions.ts:879: await requirePermission(
src/lib/fnf.functions.ts:916: await requirePermission(
src/lib/fnf.functions.ts:1234: await requirePermission(
src/lib/pilot-reconciliation.functions.ts:47: await requireOrgPermission(db, "payroll.run", PILOT_RECONCILIATION_DENIED);
src/lib/leave-rules.functions.ts:34: await requirePermission(
src/lib/leave-rules.functions.ts:93: await requirePermission(
src/lib/leave-rules.functions.ts:134: await requirePermission(
src/lib/locations.functions.ts:41: await requireOrgPermission(context.supabase, "policies.manage", DENIED);
src/lib/locations.functions.ts:88: await requireOrgPermission(context.supabase, "policies.manage", DENIED);
src/lib/locations.functions.ts:127: await requireOrgPermission(context.supabase, "policies.manage", DENIED);
src/lib/attendance-correction.server.ts:19: roleGrantsAtLeast(actor.roles, "manager", "attendance.correct", "managed")
src/lib/attendance-correction.server.ts:25: roleGrantsAtLeast(actor.roles, "team_lead", "attendance.correct", "team")
src/lib/attendance-correction.server.ts:46: if (holdsAtLeast(actor.roles, "attendance.correct", "org")) return;
src/lib/worktime.functions.ts:34: supabase.from("user_roles").select("role").eq("user_id", userId),
src/lib/permissions.ts:12: "hr_admin",
src/lib/permissions.ts:186: * act at least at a given reach: holdsAtLeast(roles, "request.approve", "managed") is true for a
src/lib/permissions.ts:189:export function holdsAtLeast(
src/lib/permissions.ts:203:export function roleGrantsAtLeast(
src/lib/retention.functions.ts:23: await requireOrgPermission(context.supabase, "settings.manage", DENIED);
src/lib/retention.functions.ts:63: await requireOrgPermission(context.supabase, "settings.manage", DENIED);
src/lib/retention.functions.ts:108: await requireOrgPermission(context.supabase, "settings.manage", DENIED);
src/lib/retention.functions.ts:119: await requireOrgPermission(context.supabase, "settings.manage", DENIED);
src/lib/bulk-onboarding.functions.ts:10:const ROLE_VALUES: Role[] = ["employee", "team_lead", "manager", "hr_admin"];
src/lib/bulk-onboarding.functions.ts:57: admin.from("user_roles").select("user_id, role").eq("role", "hr_admin"),
src/lib/approval-authority.server.ts:22: if (holdsAtLeast(actor.roles, "request.approve", "org")) return empty;
src/lib/approval-authority.server.ts:33: roleGrantsAtLeast(actor.roles, "manager", "request.approve", "managed")
src/lib/approval-authority.server.ts:41: roleGrantsAtLeast(actor.roles, "team_lead", "request.approve", "team")
src/lib/audit-log.functions.ts:102: await requireOrgPermission(context.supabase, "audit.view", DENIED);
src/lib/audit-log.functions.ts:153: await requireOrgPermission(context.supabase, "audit.view", DENIED);
src/lib/holidays.functions.ts:155: await requirePermission(
src/lib/holidays.functions.ts:213: await requirePermission(
src/lib/holidays.functions.ts:279: await requirePermission(
src/lib/templates.functions.ts:29: await requirePermission(
src/lib/templates.functions.ts:65: await requirePermission(
src/lib/templates.functions.ts:103: await requirePermission(
src/lib/command-palette.ts:74: const isHr = holdsAtLeast(roles, "people.edit", "org");
src/lib/command-palette.ts:75: const isManager = roleGrantsAtLeast(
src/lib/command-palette.ts:81: const isTeamLead = roleGrantsAtLeast(
src/lib/command-palette.ts:170: ...(holdsAtLeast(roles, "leave.balance.adjust", "org")
src/lib/command-palette.ts:251: const isHr = holdsAtLeast(roles, "people.edit", "org");
src/lib/command-palette.ts:252: const isManager = roleGrantsAtLeast(
src/lib/command-palette.ts:258: const isTeamLead = roleGrantsAtLeast(
src/lib/command-palette.ts:351: const canSeeCompensation = holdsAtLeast(roles, "salary.view", "org");
src/lib/command-palette.ts:352: const canSeePayrollRuns = holdsAtLeast(roles, "payroll.run", "org");
src/lib/approval.ts:60: (roleGrantsAtLeast([role], "manager", "request.approve", "managed") ||
src/lib/approval.ts:61: roleGrantsAtLeast([role], "hr_admin", "request.approve", "org"))
src/lib/approval.ts:211: const isHr = holdsAtLeast(roles, "request.approve", "org");
src/lib/approval.ts:229: approver_role: "hr_admin",
src/lib/letters.functions.ts:65: await requireOrgPermission(context.supabase, "letters.issue", DENIED);
src/lib/letters.functions.ts:88: await requireOrgPermission(context.supabase, "letters.issue", DENIED);
src/lib/letters.functions.ts:129: await requireOrgPermission(context.supabase, "letters.issue", DENIED);
src/lib/letters.functions.ts:155: await requireOrgPermission(context.supabase, "letters.issue", DENIED);
src/lib/letters.functions.ts:156: const canViewSalary = await hasOrgPermission(
src/lib/letters.functions.ts:168: await requireOrgPermission(context.supabase, "letters.issue", DENIED);
src/lib/letters.functions.ts:169: const canViewSalary = await hasOrgPermission(
src/lib/letters.functions.ts:188: await requireOrgPermission(context.supabase, "letters.issue", DENIED);
src/lib/payroll.functions.ts:102: await requirePermission(
src/lib/payroll.functions.ts:115: await requirePermission(
src/lib/payroll.functions.ts:158: await requirePermission(
src/lib/payroll.functions.ts:228: await requirePermission(
src/lib/payroll.functions.ts:408: await requirePermission(
src/lib/payroll.functions.ts:442: await requirePermission(
src/lib/payroll.functions.ts:510: await requirePermission(
src/lib/payroll.functions.ts:1112: await requirePermission(
src/lib/payroll.functions.ts:1252: await requirePermission(
src/lib/payroll.functions.ts:1429: await requirePermission(
src/lib/payroll.functions.ts:1773: await requirePermission(
src/lib/payroll.functions.ts:1956: const isHr = await hasPermission(supabase, "salary.view");
src/lib/letters.server.ts:4: * (requireOrgPermission('letters.issue'), plus salary.view for a salary letter).
src/lib/override-rules.ts:72: !holdsAtLeast(params.actorRoles.filter(isRoleKey), "people.edit", "org")
src/routes/_authenticated/codes.tsx:87: const isHr = holdsAtLeast(me?.roles ?? [], "policies.manage", "org");
src/routes/_authenticated/letters.tsx:28: if (me && !holdsAtLeast(me.roles, "letters.issue", "org")) {
src/routes/_authenticated/tax-declaration.tsx:33: const isHr = me ? holdsAtLeast(me.roles, "salary.view", "org") : false;
src/routes/_authenticated/data-retention.tsx:24: const allowed = holdsAtLeast(me?.roles ?? [], "settings.manage", "org");
src/routes/_authenticated/locations.tsx:44: const canManage = holdsAtLeast(me?.roles ?? [], "policies.manage", "org");
src/routes/_authenticated/mark.tsx:96: holdsAtLeast(roles, "attendance.correct", "org") ||
src/routes/_authenticated/mark.tsx:97: roleGrantsAtLeast(roles, "manager", "attendance.correct", "managed") ||
src/routes/_authenticated/mark.tsx:98: roleGrantsAtLeast(roles, "team_lead", "attendance.correct", "team");
src/routes/_authenticated/onboard.tsx:63: const isHr = holdsAtLeast(myRoles, "people.edit", "org");
src/routes/_authenticated/onboard.tsx:64: const isManager = roleGrantsAtLeast(
src/routes/_authenticated/onboard.tsx:89: ? ["employee", "team_lead", "manager", "hr_admin"]
src/routes/_authenticated/chains.tsx:60:const STAGE_ROLES: Role[] = ["team_lead", "manager", "hr_admin"];
src/routes/_authenticated/system-health.tsx:52: const canSeeInternals = holdsAtLeast(me?.roles ?? [], "system.health", "org");
src/routes/_authenticated/balances-import.tsx:46: ? holdsAtLeast(me.roles, "leave.balance.adjust", "org")
src/routes/_authenticated/audit-log.tsx:24: const allowed = holdsAtLeast(me?.roles ?? [], "audit.view", "org");
src/routes/_authenticated/holidays.tsx:60: const isHr = holdsAtLeast(me?.roles ?? [], "policies.manage", "org");
src/routes/_authenticated/go-live.tsx:24: const allowed = holdsAtLeast(me?.roles ?? [], "system.health", "org");
src/routes/_authenticated/report.tsx:295: {primary === "hr_admin"
src/routes/_authenticated/onboarding-checklist.tsx:49: if (me && !holdsAtLeast(me.roles, "people.view", "team")) {
src/routes/_authenticated/onboarding-checklist.tsx:61: isHr={!!me && holdsAtLeast(me.roles, "people.edit", "org")}
src/routes/_authenticated/employees.tsx:115: const isHr = holdsAtLeast(me?.roles ?? [], "people.edit", "org");
src/routes/_authenticated/employees.tsx:124: roleRows.filter((r) => r.role === "hr_admin").map((r) => r.user_id),
src/routes/_authenticated/employees.tsx:136: (r) => r.user_id === emp.user_id && r.role === "hr_admin",
src/routes/_authenticated/employees_.bulk-upload.tsx:60: const isHr = holdsAtLeast(myRoles, "people.edit", "org");
src/routes/_authenticated/employees_.bulk-upload.tsx:62: holdsAtLeast(myRoles, "people.onboard", "org") ||
src/routes/_authenticated/employees_.bulk-upload.tsx:63: roleGrantsAtLeast(myRoles, "manager", "people.onboard", "managed");
src/routes/_authenticated/route.tsx:21: // calls. Without this, each click re-issued auth.getUser() + user_roles +
src/routes/_authenticated/reimbursements.tsx:73: holdsAtLeast(roles, "payroll.run", "org") ||
src/routes/_authenticated/reimbursements.tsx:74: holdsAtLeast(roles, "reports.hr", "org");
src/routes/_authenticated/documents.tsx:46: if (me && !holdsAtLeast(me.roles, "documents.manage", "org")) {
```
