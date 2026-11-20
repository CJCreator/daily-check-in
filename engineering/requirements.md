# Requirements

> Maintained by AI-EOS (`/ai-eos:analyze`, requirement-analyst).
> **Stable IDs:** `REQ-NNN`. Never renumber, reuse or delete an ID; set its Status to `deferred` or `rejected` instead.
> `aieos trace` parses headings of the exact form `## REQ-NNN — Title` and the field table below each one.
> Never invent business requirements. Unknowns go to **Open questions**.

## Business objective

The developer's request (2026-10-30, verbatim): *"in this app lets find all the userflows and create the end to end test
for all the roles and use the seeded data for the testing - please check in all the aspects and ensure all all issues were
listed to be resolved - verify the UI issues as well as i do have a lot of UI based issues"*.

This is a quality and verification initiative over the existing CheckInDaily internal HRMS. It does not add a product
feature. It has four outcomes:

1. **Flow inventory.** Every user flow, per role, taken from the product's own documents and confirmed against the route list.
2. **Seeded end-to-end tests.** End-to-end tests per role and per flow that sign in as the seeded personas and run against
   real seeded data, with no mocked sessions.
3. **Issue inventory.** Every defect found (functional, data, permission, UI/UX) is listed so it can be resolved.
4. **UI verification.** A UI check of every screen: layout, responsiveness, loading/empty/error states, accessibility and
   visual consistency. The developer reports "a lot of UI based issues".

"check in all the aspects" is read as "check all aspects", not as "the check-in feature only" (see Q-14).

## Sources

| Source | Location | Notes |
|---|---|---|
| Developer request | Conversation, 2026-10-30 | Verbatim above. Says nothing about priorities, deadlines, browsers or fix scope. |
| Developer decisions (via orchestrator) | Conversation, 2026-10-30 | DEC-1 and DEC-2 below |
| Internal HRMS spec | `.scratch/internal-hrms/spec.md` | Approved direction. §2 known defects (B/S/L), §4 RBAC matrix, §5 state machines, §6 flows by role, §7 phases, §8 owner decisions D1–D11 |
| Seeded onboarding guide | `docs/SEEDED-ONBOARDING-GUIDE.md` | 26-person organisation, personas, leave policy, guided demo journey. Contains the seeded password, which is **not** copied here |
| Domain and design system | `CONTEXT.md` | Glossary, design-system rules, UX conventions, role topology, accessibility floor |
| Project documentation | `docs/PROJECT-DOCUMENTATION.md` | Snapshot of 2026-09-16. §2, §8 and §9 are superseded (`docs/PROJECT-DOCUMENTATION.md:7-12`) |
| Phase 6 brief | `.scratch/internal-hrms/phase6-brief.md` | Screen conventions: `<QueryState>`, one product name "CheckInDaily", no AI wording (`:12`) |
| README | `README.md:152-167` | Seed commands |
| Seed script | `scripts/seed-company.ts` | Personas, lifecycle states, seeded requests, chains, payroll run |
| Route list and navigation | `src/routes/**`, `src/lib/nav.ts`, `src/lib/roles.ts` | Used only to confirm which flows exist, not to classify implementation status |
| Existing test assets | `playwright.config.ts`, `tests/fixtures/auth-fixtures.ts`, `tests/fixtures/playwright-fixtures.ts`, `tests/e2e/01-10`, `tests/a11y/accessibility.spec.ts`, `docs/ci-budgets.md` | Current e2e uses mock JWTs (`tests/fixtures/auth-fixtures.ts:19`) and route interception (`tests/fixtures/playwright-fixtures.ts:51`) |
| Issue tracker convention | `docs/agents/issue-tracker.md:3-11`, `docs/agents/triage-labels.md:7-11` | Local markdown issues under `.scratch/`, one file per issue, `Status:` triage label |

## Decisions and verified context (recorded; not re-opened)

| ID | Decision or fact | Source |
|---|---|---|
| DEC-1 | Seeded E2E tests and the UI sweep run against the **local Docker Supabase stack**. The stack is rebuilt from `drizzle/migrations` 0000–0098 and seeded with `scripts/seed-company.ts` in `supabase_client` mode (`SUPABASE_URL` = local API, local service-role key, `bun --no-env-file`), because the direct-SQL mode (`DATABASE_URL`) creates no `auth.users` rows and personas could not sign in. The hosted project (`hphsehdynimpbrsciekl.supabase.co`) and `.env` are not touched. | Developer, 2026-10-30; mode corrected by orchestrator after verification |
| DEC-2 | The signed-in UI sweep across all roles happens **during analysis**. | Developer, 2026-10-30 |
| D2 | Five roles: employee, team lead, manager, HR (includes payroll), admin | `spec.md:398` |
| D3 | All HR users see salaries, bank and tax details | `spec.md:399` |
| D5 | One check-in and one check-out per day, plus breaks | `spec.md:401` |
| D6 | 90-day alumni access after final settlement | `spec.md:402`, `spec.md:257` |
| D7 | Sign-in is email and password only | `spec.md:403` |
| D10 | Wire up the TDS engine; delete payouts and GL | `spec.md:406` |
| D11 | A second, different HR or Admin user confirms payroll publish and F&F settlement | `spec.md:407`, `spec.md:261` |
| OD-1 | The HR admin keeps the `roles.assign` permission | Owner decision (orchestrator brief) |
| OD-2 | GitHub CI runs only lint, typecheck and build. Test suites run locally. This supersedes `spec.md:418`. | Owner decision (orchestrator brief) |
| FACT-1 | The local DB has 26 seeded auth users and employees (domain `kirotech.in`). `user_roles`: employee=20, team_lead=4, manager=1, hr_admin=1. **No seeded user holds a separate `admin` role**, and there is no second HR/Admin user. | Orchestrator-verified |
| FACT-2 | ~~The local DB lacks objects from migrations 0050 and 0090–0095.~~ Superseded 2026-10-30: the local stack was reset and all 99 migrations 0000–0098 replayed without error, then seeded. The seed needed three local workarounds (see `repo-analysis.md` / ISSUE log: `user_roles` upsert conflict, non-idempotent re-run, payslips inserted into an already-published run). | Orchestrator-verified |
| FACT-3 | The existing Playwright specs authenticate with mock JWTs and intercept Supabase endpoints, so they never exercise real seeded data. | Orchestrator-verified; `tests/fixtures/auth-fixtures.ts:19`, `tests/fixtures/playwright-fixtures.ts:51` |
| FACT-4 | Roles in code are `employee`, `team_lead`, `manager`, `hr_admin`, `admin` (`src/lib/roles.ts:1`). The spec's target `hr` role is still `hr_admin` in code and in the seed (`scripts/seed-company.ts:364`). | Code |

## User roles

Every role is also an employee with self-service obligations (`spec.md:268`, `docs/SEEDED-ONBOARDING-GUIDE.md:51`).

| Role | Description | Key needs | Seeded persona(s) |
|---|---|---|---|
| Employee | Self-service, scope `self` | Check in/out, attendance, leave, corrections, payslips, tax declaration, documents, reimbursements, profile, holidays (`spec.md:272`, `nav.ts:71-81`) | 20 members, e.g. Ananya Sharma |
| Team lead | Leads one team, scope `team` | Team approvals, team roster, attendance correction, team report, work hours, onboarding checklist (`spec.md:273`, `nav.ts:83-95`) | Arjun Mehta, Deepika Raman, Siddharth Sen, Meenakshi Sundaram |
| Manager | Manages 1..n teams, scope `managed`, plus skip-level reports | Approvals across managed teams, step-in, skip-level override, people and onboarding in managed teams (`spec.md:156-162`, `nav.ts:89`) | Vikramaditya Singhania (all four teams) |
| HR | HR operations and payroll, scope `org` | People, onboarding/offboarding and F&F, balances, payroll, statutory exports, policies, HR reports, documents, letters, assets (`spec.md:139`, `spec.md:274`) | Kavita Rao (seeded as `hr_admin`) |
| Admin | System administrator | Roles and access, settings, system health, audit log, data retention, second-person confirmation (`spec.md:140`, `spec.md:275`) | **No admin-only persona is seeded (FACT-1).** Kavita Rao's `hr_admin` role carries admin capabilities in code (`nav.ts:167-174`). |
| Skip-level manager (relationship, not a role) | Override for skip-level reports | Approve or reject out of band (`docs/PROJECT-DOCUMENTATION.md:40`, `:182-190`) | Vikramaditya Singhania for members; Kavita Rao for team leads (`docs/SEEDED-ONBOARDING-GUIDE.md:55-56`) |
| Alumni (state, not a role) | Settled leaver | Payslips, exit letters, profile only, within the window (`spec.md:257`, `nav.ts:194-201`) | Harish Pillai (settled and archived) |
| Test engineer / developer | Runs the suites locally | One command, a readable report, deterministic results | n/a |

### Seeded personas available for testing

Names and emails only. Credentials are documented in `docs/SEEDED-ONBOARDING-GUIDE.md` §4 and are deliberately not reproduced here.

| Persona | Email | Seeded role | Team / scope | Seeded state useful for tests | Source |
|---|---|---|---|---|---|
| Kavita Rao | kavita.rao@kirotech.in | hr_admin | Org; skip-level for team leads | Created the seeded June 2026 published run | `scripts/seed-company.ts:409-431`, `:1985` |
| Vikramaditya Singhania | vikram.singhania@kirotech.in | manager | All four teams; skip-level for members | Varun Reddy's request waits at his step | `scripts/seed-company.ts:436-458`, `:1468-1480` |
| Arjun Mehta | arjun.mehta@kirotech.in | team_lead | Frontend Platform | Ananya Sharma's request waits at his step | `docs/SEEDED-ONBOARDING-GUIDE.md:141` |
| Deepika Raman | deepika.raman@kirotech.in | team_lead | Backend Infrastructure | Uncapped PF | `docs/SEEDED-ONBOARDING-GUIDE.md:151` |
| Siddharth Sen | siddharth.sen@kirotech.in | team_lead | DevOps & QA (team-level CL override) | | `docs/SEEDED-ONBOARDING-GUIDE.md:161`, `:194-197` |
| Meenakshi Sundaram | meenakshi.sundaram@kirotech.in | team_lead | Product & Design | Account `pending`, no first login yet | `scripts/seed-company.ts:535-555` |
| Ananya Sharma | ananya.sharma@kirotech.in | employee | Frontend Platform | CL pending at step 1, dated seed day + 5 | `scripts/seed-company.ts:1412-1424` |
| Rohan Joshi | rohan.joshi@kirotech.in | employee | Frontend Platform | CL pending at step 2 (same date as Ananya's); a second CL approved, dated seed day − 1 | `scripts/seed-company.ts:1426-1438`, `:1482-1494` |
| Karthik Nair | karthik.nair@kirotech.in | employee | Frontend Platform | CL rejected with a reason | `scripts/seed-company.ts:1440-1452`, `:608-612` |
| Shreya Iyer | shreya.iyer@kirotech.in | employee | Frontend Platform | CL withdrawn | `scripts/seed-company.ts:1454-1466` |
| Tushar Kulkarni | tushar.kulkarni@kirotech.in | employee | Frontend Platform | ESI eligible | `docs/SEEDED-ONBOARDING-GUIDE.md:146` |
| Varun Reddy | varun.reddy@kirotech.in | employee | Backend Infrastructure | CL pending at the manager step after a timeout, dated seed day − 2 | `scripts/seed-company.ts:1468-1480` |
| Pooja Bhatt, Nikhil Verma, Divya Menon, Amitav Das | `<first>.<last>@kirotech.in` | employee | Backend Infrastructure | Amitav Das is ESI eligible | `docs/SEEDED-ONBOARDING-GUIDE.md:153-156` |
| Sneha Patil, Abhinav Saxena, Ritu Chakraborty, Pranav Hegde | `<first>.<last>@kirotech.in` | employee | DevOps & QA | Pranav Hegde is ESI eligible | `docs/SEEDED-ONBOARDING-GUIDE.md:162-166` |
| Gaurav Tiwari | gaurav.tiwari@kirotech.in | employee | DevOps & QA | Notice period, last working day 2026-10-15 | `scripts/seed-company.ts:890-897` |
| Aishwarya Nair, Neha Gokhale | `<first>.<last>@kirotech.in` | employee | Product & Design | Neha Gokhale is ESI eligible | `docs/SEEDED-ONBOARDING-GUIDE.md:172`, `:176` |
| Rahul Deshmukh | rahul.deshmukh@kirotech.in | employee | Product & Design | Settlement drafted, last working day 2026-08-31 | `scripts/seed-company.ts:971-978` |
| Tanya Kapoor | tanya.kapoor@kirotech.in | employee | Product & Design | Clearance pending, last working day 2026-09-15 | `scripts/seed-company.ts:1002-1009` |
| Harish Pillai | harish.pillai@kirotech.in | employee | Product & Design | Settled and archived 2026-06-30, inactive; holds the **only** seeded published payslip (June 2026) | `scripts/seed-company.ts:1033-1040`, `:1803`, `:1978-2012` |

## Documented flows per role (source-derived scope for REQ-001)

This is the flow inventory for REQ-001. It holds **70 flows**: 5 AUTH, 16 EMP, 10 TL, 8 MGR, 20 HR, 7 ADM, 3 LIFE and
1 SYS (`engineering/repo-analysis.md:203`, `:232`; any earlier count of 74 was wrong, ISS-31). Every row comes from a cited
document or route. Whether each flow is implemented is for the repository analysis to classify
(`engineering/repo-analysis.md` "Flow classification").

Each flow carries the eight fields required by REQ-001: **ID**, **Role(s)**, **Seeded persona**, **Entry route(s)**,
**Seeded preconditions**, **Steps**, **Expected outcome** and **Source**. Conventions:

- *Entry route(s)* are app paths; the implementing file under `src/routes/_authenticated/` is listed in the route coverage
  table at the end of this section. Legacy paths `/dashboard`, `/attendance`, `/leave`, `/payroll` and `/settings` redirect
  (`nav.ts:63-69`).
- *Seeded preconditions* cite `scripts/seed-company.ts` or the guide. "Not seeded" means the flow needs data created by a
  test or by a supplementary fixture (Q-01, ISS-07).
- *Source* cites the document lines the flow is taken from. Where sources disagree, the cell cites **both** statements and
  the conflict ID (C-1..C-10) plus its issue (ISS-nn) from `engineering/repo-analysis.md`; the expected outcome follows
  `spec.md` and the owner decisions (Q-04 recommendation).
- Persona names are as in the persona table above; emails are `<first>.<last>@kirotech.in`. No credentials are recorded.

**Authentication and session (all roles)**

| ID | Role(s) | Seeded persona | Entry route(s) | Seeded preconditions | Steps | Expected outcome | Source |
|---|---|---|---|---|---|---|---|
| F-AUTH-01 | All | Ananya Sharma (any active persona) | `/auth`; sign-out from the AppShell menu | Active account with seeded password (`docs/SEEDED-ONBOARDING-GUIDE.md` §4) | 1. Open `/auth`. 2. Enter email and password, submit. 3. From the shell, choose sign out. | Lands on `/home` showing the persona's name; a wrong password shows an error and stays on `/auth`; sign-out returns to `/auth` | `spec.md:295-297` (D7), `spec.md:403`; `src/routes/auth.tsx:85-91` |
| F-AUTH-02 | New hire (any role) | Not seeded: an employee onboarded by a test (F-HR-03) | `/set-password` from an invite or reset link | Local stack mail capture provides the link | 1. Open the link. 2. Read the rules shown before typing. 3. Enter password and confirmation, submit. 4. Repeat with an expired link. | Short (<8) or mismatched passwords are refused; a valid pair signs in; an expired link offers "send a new link" | `spec.md:296-297`; `src/routes/set-password.tsx:46`, `:106-107`, `:242-250`; `src/lib/security.ts:7` |
| F-AUTH-03 | All | Any; also an anonymous visitor | `/`; legacy paths `/dashboard`, `/attendance`, `/leave`, `/payroll`, `/settings` | None | 1. Open `/` signed out. 2. Sign in, open `/` again. 3. Open a legacy path. 4. Look for a sign-up control on `/auth`. | Signed out → `/auth`; signed in → `/home`; legacy paths redirect to their new path; no sign-up or "Request a demo" control | `spec.md:290-292`; `docs/PROJECT-DOCUMENTATION.md:196-197`; `src/routes/index.tsx:8-13`; `nav.ts:63-69`; `src/routes/_authenticated/route.tsx:17-57` |
| F-AUTH-04 | Employee or team lead with a pending account | Meenakshi Sundaram | `/auth` → `/home` | Account status `pending`, no first login (`scripts/seed-company.ts:535-555`); Q-09 governs whether she can sign in | 1. Sign in as Meenakshi. 2. As Kavita Rao, open notifications. | Meenakshi's status becomes active; HR receives a first-login notification | `docs/PROJECT-DOCUMENTATION.md:205-206`; `scripts/seed-company.ts:554-555`; `src/lib/data.ts:109-116` (`mark_first_login`) |
| F-AUTH-05 | HR, Admin | Kavita Rao; admin-only fixture persona (Q-01) | Any authenticated route | Signed-in privileged session | 1. Sign in. 2. Advance simulated time 30 minutes with no activity (Q-11). 3. Perform any action. | The session ends and the next action requires sign-in. Known gap: an admin-only session is not timed out (ISS-14) | `CONTEXT.md:163-165`; `src/components/AppShell.tsx:135-144`; `src/lib/security.ts:8` |

**Employee (every persona)**

| ID | Role(s) | Seeded persona | Entry route(s) | Seeded preconditions | Steps | Expected outcome | Source |
|---|---|---|---|---|---|---|---|
| F-EMP-01 | Employee (all roles as self) | Ananya Sharma; repeated as Arjun Mehta, Vikramaditya Singhania, Kavita Rao | `/home` (masthead); `/mark` | No work session for today (IST); the seed writes no sessions for the seed day | 1. Check in from Home. 2. Start a break, end it. 3. Check out. 4. Open `/mark` for today. | One session for the day including the break; check-in takes 1 action (`docs/ci-budgets.md:78`). **Conflict C-6:** `spec.md:240` (D5, one check-in/out plus breaks) vs `docs/SEEDED-ONBOARDING-GUIDE.md:277` and `CONTEXT.md:65-67`, `:334` (1-tap "Mark Present (Office)", several sessions); expected outcome follows D5 | `spec.md:240-244`; `docs/ci-budgets.md:78`; C-6 (REQ-025 AC-3) |
| F-EMP-02 | Employee | Ananya Sharma | `/home` | As F-EMP-01 | 1. Open Home unmarked. 2. Use the masthead primary action. 3. Reload Home. | The masthead shows the recorded state and time and the action is not offered again that day. **Conflict C-6** as above: guide/CONTEXT describe a "Mark Present" state model, D5 a check-in model | `CONTEXT.md:332-336`; `docs/SEEDED-ONBOARDING-GUIDE.md:277` vs `spec.md:240`; C-6 |
| F-EMP-03 | Employee | Ananya Sharma | `/mark` | Seeded attendance entries for prior months (`scripts/seed-company.ts` attendance section); a past working day with no entry | 1. Open `/mark`. 2. Move to a past month. 3. Select a past unmarked working day. | The day is locked for self-service and offers "Request correction"; past days with no entry show a muted glyph | `spec.md:227-233`; `CONTEXT.md:338`, `:281`; `src/routes/_authenticated/mark.tsx:113` |
| F-EMP-04 | Employee | Pranav Hegde | `/mark` → correction dialog; tracked on `/requests` | A past unmarked working day; Siddharth Sen is his lead | 1. Open the past day on `/mark`. 2. Choose "Request correction", pick the code, give a reason, submit. 3. Open `/requests`. | A regularization request is listed as pending for Siddharth Sen | `spec.md:229`, `spec.md:350`; `src/lib/regularization.functions.ts:12,39` |
| F-EMP-05 | Employee | Ananya Sharma | Leave sheet from `/home`, `/requests`, `/mark` and the command palette | CL balance seeded; Frontend Platform CL chain (`scripts/seed-company.ts:1219-1233`) | 1. Open the leave sheet from Home. 2. Pick one day; submit. 3. Repeat with a date range. 4. Open the sheet from each other entry point. | Each submission completes in at most 3 actions; `/requests` shows one row per request with the date range and step subtitle | `spec.md:280-282`; `CONTEXT.md:337`; `docs/ci-budgets.md:79`; `src/components/leave/LeaveRequestSheet.tsx` |
| F-EMP-06 | Employee | Ananya Sharma (pending, step 1), Rohan Joshi (pending step 2 + approved), Karthik Nair (rejected), Shreya Iyer (withdrawn) | `/requests` | Six seeded leave requests (`scripts/seed-company.ts:1411-1495`) | 1. Sign in as each persona. 2. Open `/requests`. 3. Open a row's history. | Each seeded request shows its state, the step subtitle ("waiting at …") and the event history; the rejected one shows the approver's reason | `CONTEXT.md:339`; `docs/SEEDED-ONBOARDING-GUIDE.md:279`; `src/routes/_authenticated/requests.tsx`; `src/components/RequestHistory.tsx` |
| F-EMP-07 | Employee | Any member; use a request created by the test | `/requests` | A pending request owned by the persona | 1. Open `/requests`. 2. Choose Withdraw on the pending row. 3. Wait past the undo window. 4. Check the approver's queue. | Row shows Withdrawn; an undo is offered briefly; the request leaves the approver's queue | `spec.md:212`; `requests.tsx:93`, `:134-153` |
| F-EMP-08 | Employee | Rohan Joshi | `/requests` | Rohan's approved CL dated seed day − 1 (`scripts/seed-company.ts:1482-1494`); a future approved leave created by the test for the positive case | 1. Open the approved row. 2. Request cancellation. 3. Repeat on a leave whose payroll period is finalized. | Leave stays approved until an approver decides; cancellation is refused when the period is finalized | `spec.md:213`, `spec.md:349`; `requests.tsx:119-120`; `src/lib/leave-approval.server.ts:238-299` |
| F-EMP-09 | Employee | Any member | `/home`, `/requests` (comp-off section) | Not seeded: a work session on a holiday or week-off, created by the test | 1. Work a session on a non-working day and check out. 2. Open the comp-off credit. 3. As the approver, approve the credit. | A comp-off credit is created and, once approved, raises the balance. Note: repo analysis found no employee-initiated "claim" action, only automatic credit at checkout (`engineering/repo-analysis.md:256`) | `spec.md:195`, `spec.md:264`; `CONTEXT.md:49-51`; `src/lib/worktime.functions.ts:346-347` |
| F-EMP-10 | Employee | Any member | Leave sheet; `/requests` balance summary | Seeded balances per leave code (`scripts/seed-company.ts` balances section; guide §5) | 1. Open the leave sheet. 2. Read the balance for each code. | Balances match the seeded policy and the persona's seeded usage | `spec.md:284`; `docs/SEEDED-ONBOARDING-GUIDE.md` §5; `src/components/leave/LeaveBalanceSummary.tsx` |
| F-EMP-11 | Employee, Alumni | Harish Pillai (only seeded payslip); others after F-HR-08 publishes a run (Q-08) | `/my-payslips` | June 2026 published run and Harish's payslip (`scripts/seed-company.ts:1978-2012`); seed insert currently fails (ISS-02) | 1. Sign in. 2. Open `/my-payslips`. 3. Download PDF. | Each row shows period, payable days, gross, deductions and net; Download returns a PDF. **Conflict C-9:** Harish's base salary differs between `docs/SEEDED-ONBOARDING-GUIDE.md:175` and `scripts/seed-company.ts:1023`; tests assert the seeded value | `CONTEXT.md:340`; `spec.md:154`; `src/routes/_authenticated/my-payslips.tsx`; C-9 |
| F-EMP-12 | Employee | Any member; Vikramaditya Singhania for the TDS figure | `/tax-declaration`; Form 16 from `/my-payslips` | No seeded declarations (ISS-07); salaries seeded | 1. Open `/tax-declaration`. 2. Choose a regime, enter declarations, save. 3. Reload. 4. Open Form 16 download after a published run. | Declarations persist; Form 16 downloads for a year with published payslips. **Conflict C-8:** `docs/SEEDED-ONBOARDING-GUIDE.md:297` shows a flat TDS figure, `spec.md:263` (D10) computes TDS from declarations with the flat value only as an HR override; expected outcome follows D10 | `spec.md:263`, `spec.md:377`; `src/routes/_authenticated/tax-declaration.tsx`; `src/features/tax/components/Form16Button.tsx`; C-8 |
| F-EMP-13 | Employee, Alumni | Any member; the recipient of a letter issued in F-HR-14 | `/my-documents` | No seeded documents or letters (ISS-07) | 1. HR uploads a document or issues a letter (F-HR-13/14). 2. Employee opens `/my-documents`. | Own documents and issued letters are listed and downloadable; nobody else's appear. Known gap: alumni cannot reach `/my-documents` (ISS-13) | `spec.md:378-379`; `src/routes/_authenticated/my-documents.tsx`; `src/lib/documents.functions.ts:109` |
| F-EMP-14 | Employee | Any member | `/reimbursements` | No seeded claims (ISS-07); categories from migration 0096 | 1. Open `/reimbursements`. 2. New claim: category, amount, receipt file, submit. 3. Track the claim's state. | The claim is listed as submitted with its receipt and moves through states as HR decides (F-HR-16) | `spec.md:382`; `src/routes/_authenticated/reimbursements.tsx`; `src/lib/reimbursements.functions.ts:168` |
| F-EMP-15 | Employee (holidays: every non-alumni role; HR sees holidays under Policies) | Tushar Kulkarni | `/profile`; `/holidays` | Seeded profile fields; seeded company holidays (`scripts/seed-company.ts` holidays section) | 1. Open `/profile`. 2. Open `/holidays`. | Profile shows only the persona's own record; Holidays lists the seeded calendar for the persona's location | `nav.ts:71-81`, `:161`; `src/routes/_authenticated/profile.tsx`; `src/routes/_authenticated/holidays.tsx` |
| F-EMP-16 | All | Ananya Sharma after F-TL-02/F-TL-03; any member after F-HR-17 or F-HR-08 | Notification bell in the AppShell (any authenticated route) | Notifications are created by other flows; none seeded | 1. Trigger a decision, a publish or an announcement for the persona. 2. Open the bell. 3. Follow the deep link. | The notification appears, reads as the event, and the deep link opens the matching screen | `docs/PROJECT-DOCUMENTATION.md:222-231`; `src/components/NotificationBell.tsx`; `src/lib/notifications.ts:20-32` |

**Team lead (scope: led team)**

| ID | Role(s) | Seeded persona | Entry route(s) | Seeded preconditions | Steps | Expected outcome | Source |
|---|---|---|---|---|---|---|---|
| F-TL-01 | Team lead | Arjun Mehta | `/home` | Leads Frontend Platform; Ananya Sharma's CL pending at his step (`scripts/seed-company.ts:1412-1424`); no sessions today | 1. Sign in. 2. Read the Home team block. | Shows his own check-in, the team's pending approvals (Ananya's), and today's roster with unmarked members first | `spec.md:285`; `CONTEXT.md:371-377`; `docs/SEEDED-ONBOARDING-GUIDE.md:281-286`; `src/components/home/TeamBlock.tsx:58` |
| F-TL-02 | Team lead | Arjun Mehta (then Ananya Sharma to verify) | `/home` team block or `/approvals` | Ananya's request at step 1 of the Frontend Platform CL chain (`scripts/seed-company.ts:1219-1233`, `:1412-1424`) | 1. Open the request. 2. Approve (1 action, undo offered 5 s). 3. Sign in as Ananya, open `/requests`. | The request advances to step 2 and is **not** shown as Approved to Ananya. **Conflict C-2:** step 2 routes to `hr_admin` in the seed (`scripts/seed-company.ts:1219-1233`, `:1231`) but the guide (`docs/SEEDED-ONBOARDING-GUIDE.md:287`) and the seed comment (`scripts/seed-company.ts:1434`) say "Engineering Manager review"; the test asserts the chain the seed actually configures and logs C-2 | `docs/SEEDED-ONBOARDING-GUIDE.md:287`; `spec.md:218`; `src/lib/approvals.functions.ts:585`; C-2 (REQ-025 AC-3) |
| F-TL-03 | Team lead | Arjun Mehta (then the requester) | `/approvals` | A pending Frontend Platform request at his step (seeded or created by F-EMP-05) | 1. Choose Reject. 2. Submit without a reason. 3. Submit with a reason. 4. Requester opens `/requests`. | Rejection without a reason is refused; with a reason the requester sees Rejected and the reason | `spec.md:210`; `CONTEXT.md:349`; `src/features/approvals/components/RejectDialog.tsx:142-144` |
| F-TL-04 | Team lead | Arjun Mehta | `/approvals` (batch approve) | Ananya's and Rohan Joshi's seeded requests fall on the same date (`scripts/seed-company.ts:1412-1438`); a request with an attached note created by the test | 1. Select routine requests. 2. Open the batch summary. 3. Confirm. | Before anything is approved, the summary flags the team coverage conflict and the attached note; after confirm, each selected request advances | `CONTEXT.md:344-348`; `src/features/approvals/components/BatchApproveDialog.tsx`; `src/lib/approvals.functions.ts:680` |
| F-TL-05 | Team lead | Arjun Mehta | `/home` team block | Unmarked Frontend Platform members today | 1. Choose bulk mark. 2. Pick the code. 3. Review the confirmation. 4. Confirm. | Confirmation lists each person and the code before writing; at most 3 actions; the roster updates | `spec.md:285`; `docs/ci-budgets.md:83`; `src/components/home/TeamBlock.tsx:205-240`, `:446-504` |
| F-TL-06 | Team lead | Arjun Mehta | `/report` | A past unmarked working day for a Frontend Platform member | 1. Open the member's past day. 2. Choose a code; submit without a reason, then with one. | Reason is required; the day shows the corrected code; an audit-log row exists (checked in F-ADM-02) | `spec.md:227`, `spec.md:234`; `CONTEXT.md:353`; `src/routes/_authenticated/report.tsx`; `src/lib/approvals.functions.ts:1041` |
| F-TL-07 | Team lead | Siddharth Sen (after Pranav Hegde's F-EMP-04) | `/approvals` (regularization type) | Pranav's regularization request from F-EMP-04; none seeded | 1. Open the regularization request. 2. Approve or reject with a reason. 3. Pranav opens `/mark`. | On approve, the day shows the corrected code; on reject, Pranav sees the reason | `spec.md:350`; `engineering/repo-analysis.md:270` (decision UI not yet traced) |
| F-TL-08 | Team lead | Deepika Raman | `/report`; `/work-hours` | Leads Backend Infrastructure; seeded attendance entries | 1. Open `/report`. 2. Open `/work-hours`. | Only Backend Infrastructure members appear in both; no other team's data in page or responses | `nav.ts:83-87`; `spec.md:159-160`; `src/routes/_authenticated/work-hours.tsx` |
| F-TL-09 | Team lead | Siddharth Sen | `/onboarding-checklist` | No seeded tasks or probation dates (ISS-07); tasks created by F-HR-19 for a DevOps & QA hire | 1. Open `/onboarding-checklist`. 2. Complete a task for a team member. | Only the led team's hires are listed; the task's completion persists | `nav.ts:91-95`, `:165`; `spec.md:380`; `src/routes/_authenticated/onboarding-checklist.tsx` |
| F-TL-10 | Team lead | Not seeded: a supplementary team-lead persona with no team (Q-01) | `/home`, `/approvals` | A `team_lead` role with no `teams.lead` assignment | 1. Sign in. 2. Open Home and Approvals. 3. Check in. | An empty-state banner explains there is no team; self-service (check-in, leave) still works | `CONTEXT.md:406`; `engineering/repo-analysis.md:273` (banner not yet located) |

**Manager (scope: managed teams plus skip-level reports)**

| ID | Role(s) | Seeded persona | Entry route(s) | Seeded preconditions | Steps | Expected outcome | Source |
|---|---|---|---|---|---|---|---|
| F-MGR-01 | Manager | Vikramaditya Singhania (then Varun Reddy) | `/approvals` | Varun Reddy's CL waiting at the manager step of the org-default chain after a timeout, dated seed day − 2 (`scripts/seed-company.ts:1468-1480`) | 1. Open Varun's request. 2. Approve. 3. Varun opens `/requests` and `/mark`. | Varun sees Approved; the day shows the leave code. **Conflict C-3:** the seeded timeout event (`scripts/seed-company.ts:1586`) and `docs/SEEDED-ONBOARDING-GUIDE.md:215-218` describe timeout as auto-approval/HR sign-off; `spec.md:211` says escalate, never on the final stage | `spec.md:158`; `scripts/seed-company.ts:1468-1480`; C-3 |
| F-MGR-02 | Manager | Vikramaditya Singhania | `/approvals` | A request waiting at a team-lead step in a managed team (Ananya's seeded request, or one created by F-EMP-05) | 1. Open the request at the lead's step. 2. Step in and approve. 3. Open the request history. | History records Vikramaditya and his role as actor; the request moves to the next step | `spec.md:218`; `CONTEXT.md:356-357`; `src/lib/approval-authority.ts` |
| F-MGR-03 | Skip-level manager (relationship) | Vikramaditya Singhania (skip-level for members); Kavita Rao (for team leads) | `/approvals` skip-level section | Vikram is skip-level for all members (`docs/SEEDED-ONBOARDING-GUIDE.md:55-56`); a pending member request | 1. Open the skip-level section. 2. Override: approve, then on another request reject with a reason. 3. Check the bypassed lead's notifications. | History records a skip-level override; the bypassed team lead is notified | `docs/PROJECT-DOCUMENTATION.md:40`, `:182-190`; `src/features/approvals/components/SkipLevelSection.tsx:73-90`; `src/lib/approvals.functions.ts:834` |
| F-MGR-04 | Manager | Vikramaditya Singhania | `/report` | A past unmarked day of a Backend Infrastructure member | 1. Open the day in Report. 2. Correct with a reason. | Correction saved; audit entry exists; members outside managed teams are not editable | `spec.md:157`; `CONTEXT.md:354`; `nav.ts:581-621` (`canEditEmployeeAttendance`) |
| F-MGR-05 | Manager | Vikramaditya Singhania | `/employees` | Manages all four teams (`scripts/seed-company.ts:436-458`) | 1. Open `/employees`. 2. Open a member record. 3. Inspect page and network responses. | The four managed teams are listed; no base salary, bank or tax field appears in the page or its responses | `spec.md:156`; `CONTEXT.md:402`; `nav.ts:89` |
| F-MGR-06 | Manager | Vikramaditya Singhania | `/onboard` | A managed team to onboard into | 1. Open `/onboard`. 2. Fill the new hire, pick a managed team and role. 3. Save. | Role choices are employee or team lead only (no HR/Admin); the hire appears as pending in that team | `spec.md:162`; `docs/PROJECT-DOCUMENTATION.md:199-200`; `src/routes/_authenticated/onboard.tsx:88-90`; `src/lib/onboarding.server.ts:103-112` |
| F-MGR-07 | Manager | Vikramaditya Singhania | `/report`; `/work-hours` | Seeded attendance for all teams | 1. Open `/report`. 2. Open `/work-hours`. | All four managed teams appear; scope is managed teams, not org settings | `spec.md:159-160`; `src/routes/_authenticated/report.tsx`; `src/routes/_authenticated/work-hours.tsx` |
| F-MGR-08 | Manager | Vikramaditya Singhania | Notification bell; scheduled job `POST /api/public/cron/probation-review` (Q-11) | No seeded `probation_end_date` (ISS-07); set one on a managed-team hire by F-HR-19 | 1. Set a probation end date that falls due. 2. Invoke the probation-review job. 3. Open Vikram's notifications. | The reminder reaches the manager. Known gap: it goes to the reporting manager or team lead, not necessarily the manager (ISS-20) | `spec.md:380`; `src/lib/onboarding-checklist.server.ts:156-164` |

**HR (scope: org)**

| ID | Role(s) | Seeded persona | Entry route(s) | Seeded preconditions | Steps | Expected outcome | Source |
|---|---|---|---|---|---|---|---|
| F-HR-01 | HR | Kavita Rao | `/employees` | 26 seeded employees in four teams; lifecycle states for Gaurav Tiwari, Tanya Kapoor, Rahul Deshmukh, Harish Pillai (`scripts/seed-company.ts:890-1040`) | 1. Open `/employees`. 2. Filter by each department/team. 3. Open a lead, then a member. | Each team shows its seeded lead and members with hierarchy links and the ESI tag; offboarding states are shown. Known gap: no department filter, `teams.department` unseeded (ISS-19) | `docs/SEEDED-ONBOARDING-GUIDE.md:268-272`; `src/routes/_authenticated/employees.tsx:39-51` |
| F-HR-02 | HR | Kavita Rao | `/employees` → edit dialog | Any seeded employee | 1. Open an employee. 2. Edit a field, save. 3. Open `/audit-log`. | The change persists and an audit-log row records actor, entity and change | `spec.md:161`, `spec.md:188`; `src/features/employees/EmployeeEditDialog.tsx`; `src/lib/employee.functions.ts:21` |
| F-HR-03 | HR | Kavita Rao | `/onboard` | A team to onboard into; a free `kirotech.in` email | 1. Open `/onboard`. 2. Enter the hire with a join date different from the salary effective date. 3. Save. | The stored join date equals the entered one; the hire is pending with an invite (F-AUTH-02) | `spec.md:251-253`; `src/routes/_authenticated/onboard.tsx`; `src/lib/onboarding.functions.ts:105` |
| F-HR-04 | HR | Kavita Rao | `/employees/bulk-upload` | A CSV with valid and invalid rows prepared by the test | 1. Upload the file. 2. Review the validation preview. 3. Commit. | Invalid rows are listed before commit; valid rows are committed (partial commit); invalid ones are not | `docs/PROJECT-DOCUMENTATION.md:202-205`; `src/routes/_authenticated/employees_.bulk-upload.tsx`; `src/lib/bulk-onboarding.functions.ts` |
| F-HR-05 | HR + second HR/Admin | Kavita Rao; Gaurav Tiwari (notice), Tanya Kapoor (clearance), Rahul Deshmukh (settlement drafted); second person from Q-01 fixture | `/employees/offboarding` | Lifecycle states seeded (`scripts/seed-company.ts:890-897`, `:971-978`, `:1002-1009`); no second HR/Admin seeded (FACT-1, ISS-05) | 1. Move Gaurav to clearance. 2. Sign off Tanya's checkpoints; draft settlement. 3. Kavita tries to finalize Rahul's draft. 4. A different HR/Admin confirms. | Checkpoints belong to the settlement; the preparer's finalize is refused; after confirmation the state is settled_and_archived and the account is alumni, not banned | `spec.md:255-257`; `CONTEXT.md:115-117`; `src/lib/fnf.functions.ts:383,521,888,1227`; `0084_fnf_second_person.sql:39-58` |
| F-HR-06 | HR | Kavita Rao | `/employees` → leave balances panel; `/balances-import` | Seeded balances; a prepared opening-balance file | 1. Adjust a member's balance without a reason, then with one. 2. Import opening balances. | Adjustment without a reason is refused; with a reason the balance changes and an audit row exists; the import updates balances | `spec.md:165`, `spec.md:264`; `nav.ts:126`; `src/features/employees/LeaveBalancesPanel.tsx:49`; `src/routes/_authenticated/balances-import.tsx` |
| F-HR-07 | HR | Kavita Rao | `/report`; `/approvals` | Any team's past unmarked day; any pending request | 1. Correct a day for a member of any team with a reason. 2. Step in on a request at any step. | Both succeed org-wide; history shows Kavita as actor with her role | `spec.md:157-158`; `src/routes/_authenticated/report.tsx`; `src/routes/_authenticated/approvals.tsx` |
| F-HR-08 | HR + second HR/Admin | Kavita Rao; second person from Q-01 fixture | `/payroll-runs` | Seeded salaries and rules; one published June 2026 run (`scripts/seed-company.ts:1978-1990`); pending leave in the period creates attention items | 1. Create a draft run. 2. Resolve "{n} item(s) require attention". 3. Calculate. 4. Finalize. 5. Kavita tries to confirm publish; a different HR/Admin types PUBLISH. | Finalized payslips are immutable; the preparer's confirmation is refused; after publish employees see payslips. **Conflict C-7:** `docs/SEEDED-ONBOARDING-GUIDE.md:298` has the same HR user publish, `spec.md:261` (D11) requires a second person; outcome follows D11. **Conflict C-8:** guide `:297` flat TDS vs `spec.md:263` (D10) | `docs/SEEDED-ONBOARDING-GUIDE.md:289-298`; `spec.md:258-262`; `src/lib/payroll.functions.ts:217,401,503,1245,1766`; `0082:64-78`; C-7, C-8 |
| F-HR-09 | HR | Kavita Rao | `/payroll-runs` (exports on a published run) | A published run (seeded June 2026 or F-HR-08) | 1. Open the published run. 2. Download ECR, ESIC, PT, 24Q and the register. | Each file downloads, is not empty and lists only employees in the run | `spec.md:35`, `spec.md:174`; `src/lib/payroll-reports.functions.ts:48,111,195,282,353` |
| F-HR-10 | HR | Kavita Rao | `/employees` (salary section); `/employees/bulk-salaries` | Seeded base salaries (`scripts/seed-company.ts` salary fields, e.g. `:1023`) | 1. Open a member's salary. 2. Edit it. 3. Open bulk salaries and change several. | Changes persist with an effective date; only HR sees salaries (D3). **Conflict C-9:** Harish Pillai's base salary in `docs/SEEDED-ONBOARDING-GUIDE.md:175` differs from `scripts/seed-company.ts:1023`; the seeded value is the expected one and C-9 is logged | `spec.md:170-171`; `src/routes/_authenticated/employees_.bulk-salaries.tsx`; `src/lib/payroll.functions.ts:143`; C-9 |
| F-HR-11 | HR | Kavita Rao | `/policies`, `/chains`, `/holidays`, `/locations`, `/codes`, `/salary-rules` | Seeded shifts, leave rules, chains incl. the DevOps & QA CL override (`docs/SEEDED-ONBOARDING-GUIDE.md:194-197`), holidays, codes, salary rules | 1. Open each policy screen. 2. Read the seeded configuration. 3. Edit one value and save. | Each screen shows the seeded configuration and persists the edit. **Conflict C-5:** the guide's paths `/company-profile`, `/attendance-codes`, `/leave-rules` (`docs/SEEDED-ONBOARDING-GUIDE.md:264`, `:266`) do not exist; the app's paths are those in `nav.ts:97-108` | `spec.md:166`, `spec.md:287`; `nav.ts:97-108`; C-5 |
| F-HR-12 | HR | Kavita Rao | `/hr-reports` | Seeded headcount and attendance for 2026 months | 1. Pick a month. 2. Export CSV. | Headcount equals the seeded employees active in that month; the CSV downloads | `spec.md:376`; `src/routes/_authenticated/hr-reports.tsx`; `src/features/hr-reports/HrReportsView.tsx` |
| F-HR-13 | HR | Kavita Rao | `/documents` | No seeded documents (ISS-07) | 1. Upload a document for an employee with a type and expiry. 2. Invoke the document-expiry job (Q-11). | The document is listed for HR and for the employee (F-EMP-13); expiry produces a notification | `spec.md:378`; `src/routes/_authenticated/documents.tsx`; `src/lib/documents.functions.ts:96-268` |
| F-HR-14 | HR | Kavita Rao | `/letters` | Letter templates from migration 0093; no seeded letters | 1. Choose an employee and template. 2. Issue the letter. 3. Employee opens `/my-documents`. | The letter is numbered, issued and listed in the employee's documents. Note: designation is typed by hand (ISS-08) | `spec.md:379`; `src/routes/_authenticated/letters.tsx`; `src/lib/letters.functions.ts:164` |
| F-HR-15 | HR | Kavita Rao; Tanya Kapoor (clearance pending) | `/assets`; `/employees/offboarding` | No seeded assets (ISS-07) | 1. Register an asset and assign it to Tanya. 2. Try to complete her clearance. 3. Mark the asset returned; retry. | Clearance is blocked while the asset is unreturned and allowed after return | `spec.md:381`; `src/routes/_authenticated/assets.tsx`; `sync_asset_clearances` (migration 0091) |
| F-HR-16 | HR | Kavita Rao (after F-EMP-14) | `/reimbursements` (HR view); `/payroll-runs` | A submitted claim from F-EMP-14 | 1. Approve the claim. 2. Run the next payroll calculation (F-HR-08). 3. Open the employee's payslip. | The claim appears as an earning on that payslip | `spec.md:382`; `src/lib/reimbursements.functions.ts:295`; `src/lib/payroll.functions.ts:737-743,958` |
| F-HR-17 | HR | Kavita Rao (then a member) | `/employees` → Notify dialog | Any team | 1. Open the notify dialog. 2. Send an announcement to a team. 3. A member opens the bell. | The announcement appears in the member's notifications | `spec.md:169`; `CONTEXT.md:147-149`; `src/routes/_authenticated/employees.tsx:376` |
| F-HR-18 | HR | Kavita Rao | `/pilot-reconciliation` | Seeded attendance and the published June 2026 run | 1. Open `/pilot-reconciliation`. 2. Compare payable days. | A comparison of payable days per employee is shown with differences highlighted | `spec.md:390`; `nav.ts:143`; `src/routes/_authenticated/pilot-reconciliation.tsx` |
| F-HR-19 | HR | Kavita Rao | `/onboarding-checklist` | No seeded tasks or probation dates (ISS-07); a hire from F-HR-03 | 1. Open `/onboarding-checklist`. 2. Add tasks and a probation end date for the hire. | Tasks persist and show for the hire's lead (F-TL-09); the probation date drives F-MGR-08 | `spec.md:380`; `nav.ts:128`; `src/routes/_authenticated/onboarding-checklist.tsx` |
| F-HR-20 | HR | Kavita Rao | `/locations`; `/holidays`; `/payroll-runs` | Every seeded employee defaults to HO (`0095:81-99`); one location only | 1. Add a second location with a different holiday. 2. Move an employee there. 3. Calculate a run covering that holiday. | That employee's payable days reflect the location holiday; HO employees are unchanged | `spec.md:383`; `src/routes/_authenticated/locations.tsx`; `src/lib/payroll.functions.ts:664-675,855-857` |

**Admin**

| ID | Role(s) | Seeded persona | Entry route(s) | Seeded preconditions | Steps | Expected outcome | Source |
|---|---|---|---|---|---|---|---|
| F-ADM-01 | Admin (HR admin keeps `roles.assign`, OD-1) | Kavita Rao; admin-only fixture persona (Q-01) | `/access` | Seeded `user_roles` employee=20, team_lead=4, manager=1, hr_admin=1 (FACT-1) | 1. Open `/access`. 2. Read the permission matrix. 3. Grant team lead to an employee, then remove it. 4. Assign a manager team. 5. Open grant history. | Each change appears in the grant history and the audit log. **Conflict C-4:** `spec.md:132-142` targets `hr` + `admin`, while `docs/SEEDED-ONBOARDING-GUIDE.md:135` and `scripts/seed-company.ts:364` use `hr_admin` and no admin-only user is seeded; tests use the fixture persona of Q-01 and log C-4 | `spec.md:185-186`, `spec.md:341`; `src/routes/_authenticated/access.tsx`; `src/lib/access.functions.ts:60-300`; C-4 (ISS-05) |
| F-ADM-02 | Admin, HR | Kavita Rao; admin-only fixture persona | `/audit-log` | Audit rows produced by F-HR-02, F-TL-06, F-ADM-01 | 1. Open `/audit-log`. 2. Filter by actor Kavita Rao, an entity and a date range. | Only matching rows are listed; the log is append-only | `spec.md:187`, `spec.md:342`; `src/routes/_authenticated/audit-log.tsx`; `src/features/audit-log/AuditLogScreen.tsx:28` |
| F-ADM-03 | Admin, HR | Kavita Rao; admin-only fixture persona | `/settings/organization` | Seeded `company_profile` | 1. Change a value on two tabs. 2. Save one tab. 3. Reload. | Only the saved tab's change persists. **Conflict C-10:** `spec.md:275` gives Admin organization, notifications, integrations, data retention and system health; `nav.ts:175` gives admin only Roles & access, Audit log and Go-live, and the page gates on `isHrAdmin` (`settings_.organization.tsx:55,113`); no integrations UI exists. Q-16 (answered): follow spec §4.3. **Conflict C-5:** the guide's `/company-profile` (`docs/SEEDED-ONBOARDING-GUIDE.md:264`) is not a route | `spec.md:176`, `spec.md:288`; `src/routes/_authenticated/settings_.organization.tsx:148-175`; C-10 (ISS-10), C-5 |
| F-ADM-04 | Admin, HR | Kavita Rao; admin-only fixture persona | `/system-health` | Cron job runs recorded by the scheduled jobs | 1. Open `/system-health`. 2. Choose "Run timeout check now". 3. Read the confirmation. | A run is recorded and the confirmation uses the button's verb (gap: ISS-22). **Conflict C-10:** `spec.md:275` gives Admin system health; `nav.ts:175` and the `isHrAdmin` gate (`system-health.tsx:50,123`) deny an admin-only user | `spec.md:112`, `spec.md:177`; `CONTEXT.md:328`; `src/routes/_authenticated/system-health.tsx:105-121,197-203`; C-10 (ISS-10) |
| F-ADM-05 | Admin, HR | Kavita Rao; admin-only fixture persona | `/data-retention` | Seeded data older than the retention window (Harish Pillai settled 2026-06-30) | 1. Open `/data-retention`. 2. Start a dry run. 3. Read the report. 4. Purge. | The dry run reports affected records and deletes nothing; purge removes only the reported records. **Conflict C-10:** `spec.md:275` vs `nav.ts:175` (admin-only cannot reach the route) | `spec.md:384`; `src/routes/_authenticated/data-retention.tsx`; `src/lib/retention.functions.ts:23`; C-10 (ISS-10) |
| F-ADM-06 | Admin, HR | Kavita Rao; admin-only fixture persona | `/go-live` | Seeded configuration | 1. Open `/go-live`. 2. Read each readiness item. | Each item shows a pass/fail state with its reason | `nav.ts:158-159`; `src/routes/_authenticated/go-live.tsx`; `src/features/go-live/GoLiveScreen.tsx:136` |
| F-ADM-07 | Second HR or Admin | Second HR user or admin-only persona from the Q-01 fixture (none seeded, FACT-1) | `/payroll-runs` (publish confirmation); `/employees/offboarding` (F&F finalize) | A finalized run prepared by Kavita (F-HR-08); Rahul Deshmukh's drafted settlement (F-HR-05) | 1. Kavita tries to confirm her own run/settlement. 2. The second person confirms by typing PUBLISH / finalizing. | The preparer is refused; the second person's confirmation publishes/settles. **Conflict C-7:** `docs/SEEDED-ONBOARDING-GUIDE.md:298` vs `spec.md:261` (D11). **Conflict C-4:** no admin-only or second HR user is seeded; admin lacks `fnf.settle` (ISS-12) | `spec.md:261`, `spec.md:275`; `0082_payroll_finalized_immutable.sql:64-78`; `0084_fnf_second_person.sql:39-58`; C-7, C-4 (ISS-05, ISS-12) |

**Lifecycle states and scheduled behaviour**

| ID | Role(s) | Seeded persona | Entry route(s) | Seeded preconditions | Steps | Expected outcome | Source |
|---|---|---|---|---|---|---|---|
| F-LIFE-01 | Alumni (state) | Harish Pillai (settled 2026-06-30, archived, inactive; `scripts/seed-company.ts:1033-1040`); an alumni created by F-HR-05 for the in-window case (Q-15) | `/auth` → `/home` (Alumni Vault), `/my-payslips`, `/my-documents`, `/profile`; any other route | Alumni window configured in the seed; expiry job `POST /api/public/cron/alumni-expiry` (Q-11) | 1. Sign in as an in-window alumni. 2. Open each of the four nav items. 3. Open `/mark` by URL. 4. Run the expiry job past the window; sign in again. | Inside the window only Alumni Vault, My Payslips, My Documents and My Profile are reachable and the payslip PDF downloads; other routes are denied; after the window sign-in is refused. Known gap: `/my-documents` redirects for alumni (ISS-13). **Conflict C-1:** the seed sets 180 days (`scripts/seed-company.ts:1718`) while D6 says 90 (`spec.md:257`, `:402`); 90 is expected and C-1 is logged | `spec.md:257`; `nav.ts:194-201`; `CONTEXT.md:127-129`; `src/routes/_authenticated/route.tsx:36-44`; C-1 (ISS-06) |
| F-LIFE-02 | Employee in notice / before join | Gaurav Tiwari (last working day 2026-10-15, `scripts/seed-company.ts:890-897`); a hire from F-HR-03 with a future join date | `/home`, `/mark` | Seeded last working day; join date set by the test | 1. Sign in as Gaurav after his last working day (controlled time, Q-11); try to check in. 2. Sign in as a pre-join hire; try to check in. | Both punches are refused with a clear message | `spec.md:236`; `src/lib/approvals.functions.ts:1665-1672`; migration 0030 |
| F-LIFE-03 | Multi-role user | Not seeded: supplementary multi-role persona (Q-01) | Header, Manage hubs, command palette on any route | A user holding two roles, for example team_lead + hr_admin | 1. Sign in. 2. Compare header, hubs and palette with `nav.ts` for each role. | Navigation is the union of the roles' items and every listed destination opens | `CONTEXT.md:408-409`; `nav.ts:352-399`; `src/lib/command-palette.ts:75-242` |
| F-SYS-01 | System (scheduled job); affects approvers and admin | Varun Reddy's request (already escalated, `scripts/seed-company.ts:1468-1480`, `:1586`); new requests created by the test; Kavita Rao for a stuck HR stage | `POST /api/public/cron/approval-timeouts` (Q-11); `/system-health` (F-ADM-04); `/approvals` | Chain stage timeouts seeded (`scripts/seed-company.ts:1219-1233`) | 1. Create a request; move controlled time past the stage timeout. 2. Invoke the timeout job. 3. Repeat for a request on its final stage. 4. Leave an HR stage stuck; invoke again. | A non-final stage escalates to the next stage; the final stage is never auto-approved; a stuck HR stage notifies admin (gap: notifies `hr_admin` only, ISS-15). **Conflict C-3:** `docs/SEEDED-ONBOARDING-GUIDE.md:215-218`, `CONTEXT.md:33-35`, `docs/PROJECT-DOCUMENTATION.md:173-177` and the seeded event `scripts/seed-company.ts:1586` describe auto-approval or HR sign-off on timeout; `spec.md:211` says escalate, never on the final stage; the spec is expected and C-3 is logged | `spec.md:211`, `spec.md:219`; `CONTEXT.md:33-35`; `src/lib/chain-flow.server.ts:151-153,273-285,310`; C-3 |

### Route coverage (REQ-001 AC-2)

All 37 files under `src/routes/_authenticated/` (listed with Glob on 2026-10-31) map to at least one flow. None is
"no documented flow". Routes outside `_authenticated/` are listed for completeness.

| Route file (`src/routes/_authenticated/`) | Path | Flow(s) |
|---|---|---|
| `route.tsx` | layout guard for every path below | F-AUTH-03 (legacy redirects, deny → `/home`), F-LIFE-01 (alumni allow-list), F-LIFE-03 (`canReachPath` on the union of roles); REQ-017 |
| `home.tsx` | `/home` | F-EMP-01, F-EMP-02, F-EMP-05, F-TL-01, F-TL-05, F-LIFE-01 (Alumni Vault), F-LIFE-02 |
| `mark.tsx` | `/mark` | F-EMP-01, F-EMP-03, F-EMP-04, F-LIFE-02 |
| `requests.tsx` | `/requests` | F-EMP-05, F-EMP-06, F-EMP-07, F-EMP-08, F-EMP-09, F-EMP-10 |
| `my-payslips.tsx` | `/my-payslips` | F-EMP-11, F-EMP-12 (Form 16), F-LIFE-01 |
| `tax-declaration.tsx` | `/tax-declaration` | F-EMP-12 |
| `my-documents.tsx` | `/my-documents` | F-EMP-13, F-LIFE-01 |
| `reimbursements.tsx` | `/reimbursements` | F-EMP-14, F-HR-16 |
| `profile.tsx` | `/profile` | F-EMP-15, F-LIFE-01 |
| `holidays.tsx` | `/holidays` | F-EMP-15, F-HR-11, F-HR-20 |
| `approvals.tsx` | `/approvals` | F-TL-02, F-TL-03, F-TL-04, F-TL-07, F-MGR-01, F-MGR-02, F-MGR-03, F-HR-07, F-SYS-01 |
| `report.tsx` | `/report` | F-TL-06, F-TL-08, F-MGR-04, F-MGR-07, F-HR-07 |
| `work-hours.tsx` | `/work-hours` | F-TL-08, F-MGR-07 |
| `onboarding-checklist.tsx` | `/onboarding-checklist` | F-TL-09, F-HR-19, F-MGR-08 |
| `employees.tsx` | `/employees` | F-MGR-05, F-HR-01, F-HR-02, F-HR-06, F-HR-10, F-HR-17 |
| `onboard.tsx` | `/onboard` | F-MGR-06, F-HR-03 |
| `employees_.bulk-upload.tsx` | `/employees/bulk-upload` | F-HR-04 |
| `employees_.bulk-salaries.tsx` | `/employees/bulk-salaries` | F-HR-10 |
| `employees_.offboarding.tsx` | `/employees/offboarding` | F-HR-05, F-HR-15, F-ADM-07 |
| `balances-import.tsx` | `/balances-import` | F-HR-06 |
| `payroll-runs.tsx` | `/payroll-runs` | F-HR-08, F-HR-09, F-HR-16, F-HR-20, F-ADM-07 |
| `pilot-reconciliation.tsx` | `/pilot-reconciliation` | F-HR-18 |
| `hr-reports.tsx` | `/hr-reports` | F-HR-12 |
| `policies.tsx` | `/policies` | F-HR-11 |
| `chains.tsx` | `/chains` | F-HR-11, F-SYS-01 (stage timeouts) |
| `locations.tsx` | `/locations` | F-HR-11, F-HR-20 |
| `codes.tsx` | `/codes` | F-HR-11 |
| `salary-rules.tsx` | `/salary-rules` | F-HR-11 |
| `documents.tsx` | `/documents` | F-HR-13 |
| `letters.tsx` | `/letters` | F-HR-14 |
| `assets.tsx` | `/assets` | F-HR-15 |
| `access.tsx` | `/access` | F-ADM-01 |
| `audit-log.tsx` | `/audit-log` | F-ADM-02, F-HR-02, F-TL-06 |
| `settings_.organization.tsx` | `/settings/organization` | F-ADM-03 |
| `system-health.tsx` | `/system-health` | F-ADM-04, F-SYS-01 |
| `data-retention.tsx` | `/data-retention` | F-ADM-05 |
| `go-live.tsx` | `/go-live` | F-ADM-06 |

Outside `_authenticated/`: `src/routes/index.tsx` (F-AUTH-03), `src/routes/auth.tsx` (F-AUTH-01, F-AUTH-03, F-AUTH-04,
F-LIFE-01), `src/routes/set-password.tsx` (F-AUTH-02), `src/routes/api/public/cron/*.ts` (F-MGR-08, F-HR-13, F-LIFE-01,
F-SYS-01 through Q-11) and `src/routes/api/public/health.ts` (no documented user flow: it is a machine health probe polled by
`HealthGate`, `engineering/architecture.md:47`).

### Known source conflicts (each becomes a documentation/data issue under REQ-025)

| ID | Conflict | Evidence | Flows citing it | Issue |
|---|---|---|---|---|
| C-1 | Alumni window: the seed configures 180 days, but D6 says 90 | `scripts/seed-company.ts:1718` vs `spec.md:257`, `spec.md:402` | F-LIFE-01 | ISS-06 |
| C-2 | Step 2 of the Frontend Platform casual-leave chain: the seed routes it to `hr_admin`, but the guide and the seed comment say "Engineering Manager review" | `scripts/seed-company.ts:1219-1233` vs `docs/SEEDED-ONBOARDING-GUIDE.md:287`, `scripts/seed-company.ts:1434` | F-TL-02 | REQ-025 AC-3 (issue to be filed) |
| C-3 | Timeout behaviour: the guide, CONTEXT, the snapshot doc and the seeded event describe auto-approval or HR sign-off on timeout; the spec says escalate, never on the final stage | `docs/SEEDED-ONBOARDING-GUIDE.md:215-218`, `CONTEXT.md:33-35`, `docs/PROJECT-DOCUMENTATION.md:173-177`, `scripts/seed-company.ts:1586` vs `spec.md:211` | F-MGR-01, F-SYS-01 | REQ-025 AC-3 (issue to be filed); related ISS-15 |
| C-4 | Role model: the guide and seed use `hr_admin`; the spec targets `hr` + `admin`; no admin-only user is seeded | `docs/SEEDED-ONBOARDING-GUIDE.md:135`, `scripts/seed-company.ts:364` vs `spec.md:132-142`; FACT-1 | F-ADM-01, F-ADM-07 | ISS-05, ISS-12 |
| C-5 | The guide's screen paths (`/company-profile`, `/attendance-codes`, `/leave-rules`) are not routes in the app | `docs/SEEDED-ONBOARDING-GUIDE.md:264`, `:266` vs `nav.ts:97-118` | F-HR-11, F-ADM-03 | REQ-025 AC-3 (issue to be filed) |
| C-6 | Clock-in model: the guide and CONTEXT describe a 1-tap "Mark Present (Office)" and several sessions per day; D5 says one check-in/out per day plus breaks | `docs/SEEDED-ONBOARDING-GUIDE.md:277`, `CONTEXT.md:65-67`, `CONTEXT.md:334` vs `spec.md:240` | F-EMP-01, F-EMP-02 | REQ-025 AC-3 (issue to be filed) |
| C-7 | Payroll publish: the guide has the same HR user publish after typing PUBLISH; D11 requires a second person | `docs/SEEDED-ONBOARDING-GUIDE.md:298` vs `spec.md:261` | F-HR-08, F-ADM-07 | ISS-05 |
| C-8 | TDS: the guide shows a flat TDS figure for the manager; D10 computes TDS from declarations, with the flat value only as an HR override | `docs/SEEDED-ONBOARDING-GUIDE.md:297` vs `spec.md:263` | F-EMP-12, F-HR-08 | REQ-025 AC-3 (issue to be filed) |
| C-9 | One seeded member's base salary differs between the guide and the seed (Harish Pillai) | `docs/SEEDED-ONBOARDING-GUIDE.md:175` vs `scripts/seed-company.ts:1023` | F-EMP-11, F-HR-10 | REQ-025 AC-3 (issue to be filed) |
| C-10 | Admin navigation: the spec gives Admin organization, notifications, integrations, data retention and system health; the nav model gives admin only Roles & access, Audit log and Go-live. Confirmed by `engineering/repo-analysis.md:314-325`; resolved by Q-16 (follow spec §4.3) | `spec.md:275` vs `nav.ts:175` | F-ADM-03, F-ADM-04, F-ADM-05 | ISS-10, ISS-11 |

## Constraints

- **Environment (DEC-1).** Only the local Docker Supabase stack, rebuilt from `drizzle/migrations` 0000–0098 and seeded with
  `bun run seed` through `DATABASE_URL`. The hosted project and `.env` are not touched.
- **CI (OD-2).** GitHub CI stays lint, typecheck and build. Seeded E2E, accessibility and UI suites run locally.
- **Sign-in (D7).** Email and password only; no SSO flows to test.
- **Work sessions (D5).** One check-in/out per day plus breaks.
- **Time zone.** Asia/Kolkata (IST) sets day boundaries (`CONTEXT.md:37-39`). The Playwright browser clock zone is already
  pinned to `Asia/Kolkata` (`playwright.config.ts:32-34`).
- **Existing harness.** Playwright with a single Desktop Chrome project (`playwright.config.ts:40-51`). The dev server runs
  through `bun run dev` on port 8080 (`playwright.config.ts:53-58`). Tests run `fullyParallel` (`playwright.config.ts:19`).
- **Seed scope.** The seed is idempotent, and rollback is limited to the `kirotech.in` domain and the deterministic UUIDs
  (`docs/SEEDED-ONBOARDING-GUIDE.md:305-306`).
- **Issue tracking.** Local markdown under `.scratch/<feature-slug>/issues/NN-<slug>.md`, with a `Status:` triage label
  (`docs/agents/issue-tracker.md:7-10`).
- This analysis does not change application code.
- No deadline was stated.

## Security, privacy and compliance considerations

- **Data classes in seeded data.** Names, work emails, phone numbers, PAN/UAN/ESI identifiers, bank and tax fields, and
  salaries. The data is fictional demo data, but treat it as personal data: issues and reports identify personas by name,
  email and role only.
- **Credentials.** The seeded password is published in `docs/SEEDED-ONBOARDING-GUIDE.md` §4. It must not be copied into
  requirements, issues, test reports or new test files (see Q-10). Keys from the local stack are used only by pre-flight and
  seed steps, never in the browser.
- **Environment isolation.** Mutating suites must never reach the hosted project. `scripts/seed-company.ts:2479-2480` prefers
  `LOVABLE_DB_MIGRATION_URL` over `DATABASE_URL`, and Bun loads `.env` automatically, so a value in `.env` could redirect a
  seed. REQ-003 guards against this.
- **Authorization.** Permission tests must check data exposure in the network responses the page receives, not only what the
  UI shows (REQ-017). The database is the security boundary (`docs/PROJECT-DOCUMENTATION.md:51-53`).
- **Test artifacts.** Traces, screenshots and videos on failure (`playwright.config.ts:35-37`) capture salary and identifier
  fields on HR screens. They stay local and are not committed.
- **Compliance.** Payroll values are checked against the documented statutory formulas only
  (`docs/SEEDED-ONBOARDING-GUIDE.md:87-105`). Passing these checks does not establish legal compliance.

## Requirement format

Copy this block for each requirement (the fenced example is ignored by the parser):

```markdown
## REQ-001 — Short imperative title

| Field | Value |
|---|---|
| Type | functional |
| Priority | high |
| Status | approved |
| Business value | Why this matters, in one sentence |
| Verification method | test |
| Dependencies | REQ-000, external system X |
| Risks | What could go wrong |

**Description:** One paragraph.

**Functional expectations:**
- Observable behavior 1

**Acceptance criteria:**
- AC-1: Given <context>, when <action>, then <observable result>.
```

Allowed values: Type `functional | non-functional`; Priority `critical | high | medium | low`;
Status `proposed | approved | implemented | verified | deferred | rejected`;
Verification method `test | inspection | demo | analysis`.

Priorities below are the analyst's proposal; the request states none (Q-13).

## Requirements

## REQ-001 — Inventory every user flow per role from the product documents

| Field | Value |
|---|---|
| Type | functional |
| Priority | high |
| Status | approved |
| Business value | The developer asked to "find all the userflows"; every test and issue traces back to this inventory |
| Verification method | inspection |
| Dependencies | none |
| Risks | The documents disagree with each other and with the app (C-1 to C-10); stale flows could be tested as if current |

**Description:** Produce a flow inventory covering every user flow of every role. Flows come only from the product documents
and are confirmed against `src/routes`. The "Documented flows per role" section above is the minimum scope. The inventory
does not classify implementation status.

**Source:** Developer request; `spec.md:266-300`; `docs/SEEDED-ONBOARDING-GUIDE.md:258-298`; `CONTEXT.md:332-409`; `nav.ts:71-176`.

**Functional expectations:**
- Each flow has a flow ID, role(s), seeded persona, entry route(s), seeded preconditions, steps, expected outcome and a source citation (path:line).
- The inventory covers the five roles plus the relationship and state personas: skip-level manager, alumni, notice period, pending first login and multi-role.
- When sources conflict, the flow records both statements and links the conflict issue.

**Acceptance criteria:**
- AC-1: Given the documented flow list in this file, when the inventory is reviewed, then every flow ID from F-AUTH-01 to F-SYS-01 is present with all eight fields filled.
- AC-2: Given each route file under `src/routes/_authenticated/`, when it is compared with the inventory, then it is referenced by at least one flow or listed as "no documented flow" with a reason.
- AC-3: Given a flow with conflicting sources (for example the step-2 approver of the Frontend Platform casual-leave chain, C-2), when the inventory is reviewed, then that flow cites both sources and links an issue.
Orchestrator default (not developer-confirmed): Chromium at 390, 820 and 1440 px; sweep light theme done, dark theme pending. default adopteded, then the cited lines describe that flow.

## REQ-002 — Authenticate seeded end-to-end tests as real seeded users

| Field | Value |
|---|---|
| Type | functional |
| Priority | critical |
| Status | approved |
| Business value | The developer asked to "use the seeded data for the testing"; mocked sessions (FACT-3) never exercise real data, RLS or server functions |
| Verification method | test |
| Dependencies | REQ-003, REQ-004 |
| Risks | Sign-in for every test slows the suite; a pending or inactive persona may be unable to sign in (Q-09) |

**Description:** The new seeded suites sign in through the app's email-and-password form as seeded personas. All data
comes from the local Supabase stack. The existing mock-based specs stay separate (Q-06).

**Source:** Developer request; FACT-3; `spec.md:403` (D7).

**Functional expectations:**
- Sign-in uses the `/auth` form with a seeded email and password.
- Seeded suites do not use `createMockJwt`, mock session fixtures, or request interception that replaces Supabase auth, REST, RPC or storage responses.
- A stored session counts as real only if a form sign-in against the local stack produced it in the same run.
- Delay or failure injection is allowed only in the page-state checks of REQ-019, and never substitutes response data.

**Acceptance criteria:**
- AC-1: Given the seeded suites, when their source is searched, then no seeded-suite file imports `createMockJwt` or the mock session fixtures, and no call replaces responses from the Supabase URL.
- AC-2: Given a freshly seeded local stack, when the suite signs in as Ananya Sharma (ananya.sharma@kirotech.in), then Home shows her name and Requests lists her seeded pending casual-leave request.
- AC-3: Given a seeded email with a wrong password, when sign-in is attempted, then an error is shown and the browser stays on `/auth`.

## REQ-003 — Run seeded suites and the UI sweep only against the local Docker Supabase stack

| Field | Value |
|---|---|
| Type | non-functional |
| Priority | critical |
| Status | approved |
| Business value | Mutating tests (approve, publish, settle, purge) must never reach the hosted project (DEC-1) |
| Verification method | test |
| Dependencies | none |
| Risks | `LOVABLE_DB_MIGRATION_URL` takes precedence over `DATABASE_URL` in the seed (`scripts/seed-company.ts:2479-2480`) and Bun loads `.env` automatically; the dev server reads its Supabase URL from the environment |

**Description:** Before any seed step or test, a pre-flight check resolves the Supabase URL the app under test will use and
the database URL the seed will use. It aborts unless both point to the local Docker stack. `.env` is never modified.

**Source:** DEC-1.

**Functional expectations:**
- The check fails closed. Any target that is not local (localhost, 127.0.0.1 or the Docker stack host) stops the run.
- A target naming `hphsehdynimpbrsciekl.supabase.co` always stops the run.
- The check logs the resolved hosts, never keys or passwords.

**Acceptance criteria:**
- AC-1: Given the app or seed target resolves to `hphsehdynimpbrsciekl.supabase.co`, when the seeded run starts, then it aborts before the first test or seed write, naming the offending setting.
- AC-2: Given `LOVABLE_DB_MIGRATION_URL` points at a non-local database and `DATABASE_URL` at the local stack, when the run's seed step starts, then the pre-flight aborts and neither database is seeded.
- AC-3: Given a completed run, when `.env` is compared with its state before the run, then it is unchanged.
- AC-4: Given both targets resolve to the local stack, when the run starts, then the pre-flight passes and logs the two local hosts.

## REQ-004 — Verify the local stack's schema and seed before a run

| Field | Value |
|---|---|
| Type | non-functional |
| Priority | high |
| Status | approved |
| Business value | Missing migrations (FACT-2) otherwise surface as misleading UI failures and false product defects |
| Verification method | test |
| Dependencies | REQ-003 |
| Risks | There may be no reliable per-migration marker, so object checks may need a maintained list |

**Description:** The pre-flight confirms that migrations 0000–0098 are applied to the local DB and that `bun run seed:verify`
passes before any flow test runs.

**Source:** DEC-1; FACT-1; FACT-2; `README.md:160-161`; `docs/SEEDED-ONBOARDING-GUIDE.md:243-245`.

**Functional expectations:**
- Confirms the presence of objects created by each migration from 0000 to 0098.
- Runs `bun run seed:verify` and requires every check to pass.
- Confirms the seeded role distribution (FACT-1) plus any supplementary personas approved under Q-01.
- On failure, lists the missing migrations and objects, then stops.

**Acceptance criteria:**
- AC-1: Given the local DB lacks the objects of migration 0090 (employee documents), when the pre-flight runs, then it fails and names 0090 and the missing objects.
- AC-2: Given a stack rebuilt from 0000–0098 and seeded, when the pre-flight runs, then `seed:verify` passes and `user_roles` shows employee=20, team_lead=4, manager=1, hr_admin=1 (plus approved supplementary personas).
- AC-3: Given the pre-flight failed, when the run ends, then no flow test is reported, and no issue is raised as a product defect for that cause.

## REQ-005 — Reset seeded data to a known state before each run

| Field | Value |
|---|---|
| Type | non-functional |
| Priority | high |
| Status | proposed |
| Business value | The suites change seeded data (approvals, attendance, payroll, settlements); without a reset, the second run tests different data |
| Verification method | test |
| Dependencies | REQ-003, REQ-004 |
| Risks | `audit_logs` is append-only even for the service role (`spec.md:188`), and rollback removes only seeded rows (`docs/SEEDED-ONBOARDING-GUIDE.md:306`), so rows created by tests may survive a rollback (Q-12) |

**Description:** Each full run starts from the seed baseline, either by a full rebuild of the local stack plus `bun run seed`,
or by `bun run seed:rollback` followed by `bun run seed` (strategy: Q-12).

**Source:** Developer request; `README.md:156-164`; `docs/SEEDED-ONBOARDING-GUIDE.md:305-306`.

**Functional expectations:**
- A reset step runs before each full run.
- Records that tests create, such as onboarded employees, are removed by the reset.
- No test depends on the leftovers of an earlier run.

**Acceptance criteria:**
- AC-1: Given a completed full run, when the reset and the full run are executed again, then the same tests pass and fail as in the first run, excluding tests tagged `@flaky`.
- AC-2: Given the reset has run, when `seed:verify` executes, then all checks pass and the six seeded leave requests are back in their seeded states (`scripts/seed-company.ts:1411-1495`).
- AC-3: Given an employee onboarded by a test in the previous run, when the reset completes, then that employee no longer exists in the local DB.

## REQ-006 — Keep tests deterministic for IST and seed-relative dates

| Field | Value |
|---|---|
| Type | non-functional |
| Priority | high |
| Status | proposed |
| Business value | Date-dependent flows (same-day lockout, timeouts, notice period, alumni window) must give the same result on every run |
| Verification method | test |
| Dependencies | REQ-005 |
| Risks | Seeded request dates are relative to the seed day (`scripts/seed-company.ts:1380-1401`), but lifecycle, settlement and payroll dates are fixed 2026 dates (`:892`, `:1803`, `:1981-1988`) and age as the calendar moves |

**Description:** Tests compute expected dates in IST from the seed day. They control elapsed time explicitly instead of
waiting, and they detect a stale seed.

**Source:** `CONTEXT.md:37-39`; `CONTEXT.md:61-63`; `playwright.config.ts:32-34`; `scripts/seed-company.ts:1380-1401`.

**Functional expectations:**
- The browser runs in Asia/Kolkata (already configured).
- Expected dates are derived from the IST seed day, not hard-coded.
- Time-dependent behaviour (approval timeouts, the 30-minute privileged idle timeout, the alumni window, last working day) is driven by controlled time or by invoking the scheduled job, never by real waiting (Q-11).
- A run on a later IST day than the seed day re-seeds or aborts.

**Acceptance criteria:**
- AC-1: Given a simulated browser time of 23:45 IST and then 00:15 IST the next day, when the check-in test runs at each time, then each run treats that IST calendar date as today.
- AC-2: Given the seed ran on an earlier IST day than the test run, when the suite starts, then it re-seeds or aborts with a message.
- AC-3: Given the approval-timeout test, when it runs, then it triggers the timeout check directly and finishes within the per-test timeout in `playwright.config.ts:15`.

## REQ-007 — Isolate tests that change shared seeded records

| Field | Value |
|---|---|
| Type | non-functional |
| Priority | medium |
| Status | proposed |
| Business value | Parallel workers changing the same seeded request or person cause flaky, misleading failures |
| Verification method | test |
| Dependencies | REQ-005 |
| Risks | Serial groups lengthen the run |

**Description:** Tests that change the same seeded record never run concurrently. Read-only tests can stay parallel.

**Source:** `playwright.config.ts:19` (`fullyParallel: true`); `scripts/seed-company.ts:1411-1495` (one shared set of seeded requests).

**Functional expectations:**
- Each mutating test declares the seeded records it changes, and tests sharing a record run in one serial group.

**Acceptance criteria:**
- AC-1: Given three consecutive full runs with a reset between each, at the default worker count, when the results are compared, then no test changes outcome.
- AC-2: Given two tests that act on the same seeded leave request, when the suite is listed, then both belong to the same serial group.

## REQ-008 — Test authentication and session flows end to end

| Field | Value |
|---|---|
| Type | functional |
| Priority | high |
| Status | proposed |
| Business value | Every role journey starts at sign-in; set-password and session rules protect accounts |
| Verification method | test |
| Dependencies | REQ-002, REQ-003 |
| Risks | Invite and reset links depend on the local stack's mail capture; the pending persona may be unable to sign in (Q-09) |

**Description:** Covers F-AUTH-01 to F-AUTH-05 with seeded personas.

**Source:** `spec.md:290`; `spec.md:295-297`; `docs/PROJECT-DOCUMENTATION.md:196-206`; `CONTEXT.md:163-165`.

**Functional expectations:**
- Sign in, sign out, root redirect, set password, expired link, first sign-in and the privileged idle timeout each have a test.

**Acceptance criteria:**
Orchestrator default (not developer-confirmed): keep the mock specs as a separate fast project; seeded suites are a new directory and Playwright project. default adopteded, then it lands on `/home`.
Developer 2026-10-30: **full rebuild + seed** before each full run. answereded, then the browser is sent to `/auth`.
- AC-3: Given the set-password page, when a password shorter than 8 characters or a non-matching confirmation is entered, then it is refused, and the password rules are visible before typing (`spec.md:296-297`).
- AC-4: Given an expired invite or reset link, when it is opened, then the page offers to send a new link.
- AC-5: Given Meenakshi Sundaram (seeded `pending`, no first login), when she signs in for the first time, then her status becomes active and HR receives a notification.
- AC-6: Given Kavita Rao is signed in, when 30 minutes pass without activity (simulated time), then her session ends and the next action requires sign-in.
- AC-7: Given `/auth`, when it is opened, then it offers no sign-up and no "Request a demo" link (`spec.md:292`).

## REQ-009 — Test every employee flow end to end with seeded personas

| Field | Value |
|---|---|
| Type | functional |
| Priority | high |
| Status | proposed |
| Business value | Employees are the largest group and use the app daily |
| Verification method | test |
| Dependencies | REQ-001, REQ-002, REQ-005, REQ-006 |
| Risks | Only Harish Pillai has a seeded published payslip (Q-08); the D5 check-in/out model and the 1-tap mark model may both exist or conflict (C-6) |

**Description:** One test per F-EMP flow, using seeded members. Every role is also an employee (`spec.md:268`), so the core
self-service flows also run as a team lead, the manager and HR.

**Source:** Developer request; `spec.md:272`; flows F-EMP-01 to F-EMP-16.

**Functional expectations:**
- Uses Ananya Sharma, Rohan Joshi, Karthik Nair, Shreya Iyer, Tushar Kulkarni and Pranav Hegde for their seeded states.
- Repeats check-in, apply-leave and view-payslips as Arjun Mehta, Vikramaditya Singhania and Kavita Rao.

**Acceptance criteria:**
- AC-1: Given Ananya Sharma has not checked in today (IST), when she checks in from Home, then one action records it and Home shows the recorded state with a time. When she then starts and ends a break and checks out, the day shows one session that includes the break.
- AC-2: Given Ananya Sharma, when she opens a past unmarked working day, then she cannot mark it and is offered "Request correction".
- AC-3: Given Ananya Sharma, when she applies for casual leave over a date range from Home, then she submits it in at most 3 actions, and Requests shows one row with the date range and the step subtitle (`spec.md:282`, `CONTEXT.md:339`).
- AC-4: Given an employee's own pending request created in the test, when the employee withdraws it, then it shows Withdrawn and no longer appears in the approver's queue.
- AC-5: Given Karthik Nair, when he opens Requests, then his seeded request shows Rejected with the approver's reason.
- AC-6: Given each of Ananya Sharma, Arjun Mehta, Vikramaditya Singhania and Kavita Rao, when each checks in from Home, then each check-in succeeds.
- AC-7: Given an employee with a published payslip, when they open My Payslips, then each row shows period, payable days, gross pay, deductions and net pay, and Download PDF returns a PDF (`CONTEXT.md:340`).
- AC-8: Given Tushar Kulkarni, when he opens Tax Declaration, Documents, Reimbursements, Profile and Holidays, then each screen loads and shows only his own records.

## REQ-010 — Test every team lead flow end to end with seeded personas

| Field | Value |
|---|---|
| Type | functional |
| Priority | high |
| Status | proposed |
| Business value | Team leads make the first approval and correct team attendance every day |
| Verification method | test |
| Dependencies | REQ-002, REQ-005, REQ-007, REQ-009 |
| Risks | Meenakshi Sundaram is seeded as pending (Q-09); the step-2 approver conflict (C-2) affects what Arjun's approval should produce |

**Description:** Covers F-TL-01 to F-TL-10 with Arjun Mehta, Deepika Raman and Siddharth Sen.

**Source:** Developer request; `spec.md:273`; `docs/SEEDED-ONBOARDING-GUIDE.md:281-287`; `CONTEXT.md:344-357`, `:371-377`.

**Functional expectations:**
- Each F-TL flow has at least one test, run as a lead of the matching team.

**Acceptance criteria:**
- AC-1: Given Arjun Mehta signs in, when Home loads, then it shows his own check-in, Ananya Sharma's pending request, and a Frontend Platform roster with unmarked members first.
- AC-2: Given Ananya Sharma's seeded request at step 1, when Arjun approves it, then it moves to the chain's next step, and Ananya does not see it as Approved (`spec.md:218`).
- AC-3: Given a pending request in his team, when Arjun rejects it without a reason, then the rejection is refused; when he rejects it with a reason, then the employee sees Rejected with that reason.
- AC-4: Given Ananya Sharma's step-1 request falls on the same date as Rohan Joshi's seeded request, when Arjun opens the batch approval summary, then it flags the team coverage conflict and the attached note before anything is approved.
- AC-5: Given unmarked Frontend members today, when Arjun bulk-marks them, then a confirmation lists each person and the code before anything is written.
- AC-6: Given a past unmarked day for a Frontend member, when Arjun corrects it in Report, then a reason is required and the day shows the corrected code.
- AC-7: Given Arjun, when he opens Report, Approvals or Work Hours, then only Frontend Platform members are listed.

## REQ-011 — Test every manager flow end to end, including skip-level override

| Field | Value |
|---|---|
| Type | functional |
| Priority | high |
| Status | proposed |
| Business value | The manager is the second approval tier and the skip-level safety net for 20 members |
| Verification method | test |
| Dependencies | REQ-002, REQ-005, REQ-007 |
| Risks | Only one manager is seeded and he manages all four teams, so "outside managed scope" cannot be shown with seed data alone |

**Description:** Covers F-MGR-01 to F-MGR-08 with Vikramaditya Singhania.

**Source:** Developer request; `spec.md:156-162`; `docs/PROJECT-DOCUMENTATION.md:182-190`, `:199-200`; `nav.ts:527-536`.

**Functional expectations:**
- Each F-MGR flow has at least one test.

**Acceptance criteria:**
- AC-1: Given Varun Reddy's seeded request waiting at the manager step of the org-default chain, when Vikramaditya approves it, then Varun sees Approved and the day shows the leave code.
- AC-2: Given a request waiting at a team-lead step in a managed team, when Vikramaditya steps in and approves, then the history records him and his role as the actor, and the request moves to the next step.
- AC-3: Given a request from a member whose skip-level manager is Vikramaditya, when he uses skip-level override, then the history records a skip-level override and the bypassed team lead is notified.
- AC-4: Given Vikramaditya, when he opens People & Teams, then he sees the four managed teams and no salary, bank or tax fields.
- AC-5: Given Vikramaditya, when he onboards a new employee into a managed team, then the employee appears as pending in that team, and HR and Admin are not among the role choices.
- AC-6: Given Vikramaditya, when he opens `/employees/offboarding` by URL, then access is denied.
- AC-7: Given a past unmarked day of a Backend Infrastructure member, when Vikramaditya corrects it with a reason, then the correction is saved and an audit entry exists.

## REQ-012 — Test every HR flow end to end with seeded data

| Field | Value |
|---|---|
| Type | functional |
| Priority | high |
| Status | proposed |
| Business value | HR runs people, leave, attendance and payroll for the whole company |
| Verification method | test |
| Dependencies | REQ-002, REQ-004, REQ-005, REQ-007 |
| Risks | Flows that depend on migrations 0050 and 0090–0095 cannot run until the stack is rebuilt (FACT-2) |

**Description:** Covers F-HR-01 to F-HR-20 with Kavita Rao. Payroll is in REQ-015; offboarding and F&F are in REQ-016.

**Source:** Developer request; `spec.md:274`; `spec.md:376-384`; `docs/SEEDED-ONBOARDING-GUIDE.md:262-272`.

**Functional expectations:**
- Each F-HR flow has at least one test.

**Acceptance criteria:**
- AC-1: Given Kavita Rao, when she filters People by each of the four departments, then each shows its seeded lead and members, with offboarding states shown for Gaurav Tiwari, Tanya Kapoor, Rahul Deshmukh and Harish Pillai.
- AC-2: Given Kavita onboards an employee with a join date different from the salary effective date, when the record is saved, then the stored join date equals the entered join date (`spec.md:252`).
- AC-3: Given Kavita adjusts a leave balance without a reason, then the change is refused; with a reason, then the balance changes and an audit-log row records it.
- AC-4: Given each Policies screen (shifts/leave/exit, approval chains, holidays, locations, codes, salary rules), when Kavita opens it, then it shows the seeded configuration, including the DevOps & QA casual-leave override (`docs/SEEDED-ONBOARDING-GUIDE.md:194-197`).
- AC-5: Given HR reports for a month, when Kavita exports CSV, then the headcount equals a count of the seeded employees active in that month (`spec.md:376`).
- AC-6: Given Kavita issues an HR letter to an employee, when that employee opens Documents, then the letter is listed.
- AC-7: Given an approved reimbursement claim, when the next payroll run is calculated, then the claim appears as an earning on that employee's payslip.
- AC-8: Given an asset assigned to an employee in clearance, when Kavita tries to complete the clearance, then it is blocked until the asset is marked returned or recovered.
- AC-9: Given Kavita sends an announcement to a team, when a member of that team signs in, then the announcement appears in their notifications.

## REQ-013 — Test every admin flow end to end

| Field | Value |
|---|---|
| Type | functional |
| Priority | high |
| Status | proposed |
| Business value | Admins control access, settings and audit; mistakes here affect everyone |
| Verification method | test |
| Dependencies | REQ-002, REQ-004, Q-01 |
| Risks | No admin-only persona is seeded (FACT-1), so the admin-only view cannot be tested without a supplementary persona; the admin nav may differ from the spec (C-10) |

**Description:** Covers F-ADM-01 to F-ADM-06. Capabilities run as Kavita Rao (`hr_admin`) until an admin-only persona exists
(Q-01). F-ADM-07 is in REQ-015 and REQ-016.

**Source:** Developer request; `spec.md:175-178`; `spec.md:185-188`; `spec.md:275`; `spec.md:288`; `spec.md:384`.

**Functional expectations:**
- Each F-ADM flow has at least one test.
- An admin-only persona's navigation is checked against `spec.md:275` once Q-01 is resolved.

**Acceptance criteria:**
- AC-1: Given a user with admin permissions, when they open Roles & access, then the permission matrix, role assignment, manager-team assignment and grant history are shown. When they grant and then remove the team-lead role for an employee, each change appears in the grant history and the audit log.
- AC-2: Given the audit log, when it is filtered by actor Kavita Rao and a date range, then only matching rows are listed.
- AC-3: Given unsaved changes in two Settings tabs, when the user saves one tab, then only that tab's changes persist (`spec.md:288`).
- AC-4: Given System health, when the user runs the daily approval timeout check, then a run is recorded and the confirmation matches the button's verb (`CONTEXT.md:328`).
- AC-5: Given Data retention, when the user starts a dry run, then a report of affected records is shown and no record is deleted.
- AC-6: Given an admin-only persona (if approved under Q-01), when they sign in, then navigation shows the employee items plus the admin items in `spec.md:275` and does not show People, Payroll or Policies.

## REQ-014 — Test the cross-role leave and request approval chain end to end

| Field | Value |
|---|---|
| Type | functional |
| Priority | high |
| Status | proposed |
| Business value | Approvals cross roles; hand-off defects (L3–L6, L12) only appear when several real users act in turn |
| Verification method | test |
| Dependencies | REQ-009, REQ-010, REQ-011, REQ-006 |
| Risks | The timeout behaviour differs across sources (C-3); a self-request by the only HR/Admin may have no valid approver |

**Description:** Multi-user tests in which an employee submits and successive approvers act, following the request state
machine in `spec.md:209-222`.

**Source:** `spec.md:209-222`; `spec.md:349-350`; `CONTEXT.md:344-357`; `docs/SEEDED-ONBOARDING-GUIDE.md:199-219`.

**Functional expectations:**
- Covers approve-through, reject, withdraw, cancellation, timeout escalation, self-approval guard, attached notes and regularization.

**Acceptance criteria:**
- AC-1: Given Pooja Bhatt submits casual leave on the org-default chain, when Deepika Raman approves step 1 and Vikramaditya Singhania approves step 2, then Pooja sees Approved only after step 2, the day shows CL, and her CL balance falls by the code's day weight.
- AC-2: Given a submitted request, when the step-1 approver rejects it with a reason, then later approvers never receive it and the employee sees Rejected with that reason.
- AC-3: Given an approved future-dated leave, when the employee requests cancellation, then the leave stays approved until an approver decides. If the payroll period covering the date is finalized, the cancellation is refused.
- AC-4: Given a request whose stage timeout has elapsed, when the approval timeout check runs, then a non-final stage escalates and a final stage is never auto-approved (`spec.md:211`).
- AC-5: Given Kavita Rao submits her own leave, when the chain routes it, then no step is assigned to Kavita (`spec.md:219`).
- AC-6: Given a request with an attached note, when the approver opens it, then a neutral "Note attached" chip shows the note text and no risk score is shown (`spec.md:95`).
- AC-7: Given Pranav Hegde requests a correction for a past day, when Siddharth Sen approves it, then the day shows the corrected code.

## REQ-015 — Test the payroll cycle with second-person confirmation end to end

| Field | Value |
|---|---|
| Type | functional |
| Priority | high |
| Status | proposed |
| Business value | Payroll errors change people's pay; publish is irreversible |
| Verification method | test |
| Dependencies | REQ-012, REQ-013, Q-01 |
| Risks | No second HR/Admin user is seeded (FACT-1), so publish cannot complete with seed data alone; TDS values depend on migration 0050 (FACT-2) and on D10 (C-8) |

**Description:** Covers F-HR-08, F-HR-09 and F-ADM-07 for payroll: Kavita Rao prepares, and a different HR or Admin user confirms.

**Source:** `docs/SEEDED-ONBOARDING-GUIDE.md:87-105`, `:289-298`; `spec.md:258-263`; `CONTEXT.md:320`, `:389-393`; `docs/PROJECT-DOCUMENTATION.md:208-220`.

**Functional expectations:**
- Draft, items requiring attention, calculate, finalize, publish, exports and the employee view are each verified.

**Acceptance criteria:**
- AC-1: Given Kavita creates a draft run for a month, when the run opens, then pending leave in the period and employees without a salary are listed as items requiring attention, in the wording "{n} item(s) require attention before calculation".
- AC-2: Given those items are resolved, when the run is calculated, then the PF, ESI and PT lines on Tushar Kulkarni's, Deepika Raman's and Vikramaditya Singhania's payslips follow `docs/SEEDED-ONBOARDING-GUIDE.md:87-105` for each computed gross, and match the examples at `:295-297` when payable days equal the full period.
- AC-3: Given a finalized run, when anyone tries to change a payslip line, then the change is refused (`spec.md:259`).
- AC-4: Given Kavita prepared the run, when Kavita tries to confirm publish, then the confirmation is refused. When a different HR or Admin user confirms by typing PUBLISH, then the run is published, and each included employee sees the payslip in My Payslips.
- AC-5: Given a published run, when the ECR, ESIC, PT and 24Q exports and the payroll register are downloaded, then each file downloads, is not empty and lists only employees in the run.

## REQ-016 — Test offboarding, F&F settlement and alumni access end to end

| Field | Value |
|---|---|
| Type | functional |
| Priority | high |
| Status | proposed |
| Business value | Exit pay and post-exit access are high-stakes and use four seeded lifecycle personas |
| Verification method | test |
| Dependencies | REQ-012, REQ-013, REQ-006, Q-01 |
| Risks | The seeded alumni window is 180 days, but D6 says 90 (C-1); Harish Pillai settled 2026-06-30, so under D6 his window has already ended; F&F finalize needs a second HR/Admin user |

**Description:** Covers F-HR-05, F-ADM-07 for F&F, F-LIFE-01 and F-LIFE-02, using Gaurav Tiwari, Tanya Kapoor, Rahul Deshmukh
and Harish Pillai.

**Source:** `spec.md:255-261`; `spec.md:402`; `CONTEXT.md:111-133`; `nav.ts:194-201`; `scripts/seed-company.ts:890-897`, `:971-1040`, `:1718`.

**Functional expectations:**
- Each lifecycle transition, the second-person rule, the alumni view and the window expiry each have a test.

**Acceptance criteria:**
- AC-1: Given Gaurav Tiwari in notice period, when Kavita moves him to clearance, then his clearance checkpoints are listed, each belonging to his settlement.
- AC-2: Given Tanya Kapoor in clearance pending, when every checkpoint is signed off, then her settlement can be drafted.
- AC-3: Given Rahul Deshmukh's drafted settlement prepared by Kavita, when Kavita tries to finalize it, then it is refused. When a different HR or Admin user confirms, then his state becomes settled_and_archived and his account becomes alumni rather than banned.
- AC-4: Given an alumni user inside the window, when they sign in, then navigation shows only Alumni Vault, My Payslips, My Documents and My Profile, their payslip PDF downloads, and any other route is denied.
- AC-5: Given an alumni user whose window has ended (90 days per D6), when they try to sign in, then sign-in is refused.
- AC-6: Given Gaurav Tiwari after his last working day, when he tries to check in, then it is refused (`spec.md:236`).

## REQ-017 — Enforce permission boundaries per role in navigation, URLs and data

| Field | Value |
|---|---|
| Type | functional |
| Priority | critical |
| Status | proposed |
| Business value | Salary, bank and personal data must reach only permitted roles; the spec lists ten security holes (S1–S10) |
| Verification method | test |
| Dependencies | REQ-002, REQ-001, Q-01 |
| Risks | The expected-access table depends on the target matrix while code still uses `hr_admin` (FACT-4) |

**Description:** For each role persona, open every authenticated route by URL. Compare navigation and data scope with an
expected-access table derived from the permission matrix.

**Source:** `spec.md:120-128`; `spec.md:148-178`; `CONTEXT.md:399-409`; `nav.ts:435-549`; `docs/PROJECT-DOCUMENTATION.md:404`.

**Functional expectations:**
- An expected-access table (role × route → allow/deny) is derived from `spec.md:148-178` and reviewed before use.
- Data checks cover the network responses the page receives, not only what is rendered.
- If a multi-role persona is approved (Q-01), their navigation is checked to be the union of their roles (F-LIFE-03).

**Acceptance criteria:**
- AC-1: Given each role persona and each route under `src/routes/_authenticated/`, when the route is opened by URL, then the outcome (shown or denied) matches the expected-access table, and every mismatch is recorded as a permission issue.
- AC-2: Given Arjun Mehta, when any screen he can open lists employees, then no employee outside Frontend Platform appears in the page or its responses.
- AC-3: Given Ananya Sharma, when she opens `/employees`, `/payroll-runs`, `/report`, `/approvals` or `/access` by URL, then access is denied and no other employee's data is received.
- AC-4: Given any persona without `salary.view`, when any screen loads, then no base salary, bank account or tax identifier of another employee appears in the page or its responses.
- AC-5: Given a denied route, when it is opened, then the user sees a clear denial or a redirect, never a blank page or a loader that does not end.
- AC-6: Given each role persona, when the header, the Manage hubs and the command palette are opened, then they list the same destinations, and each listed destination opens (`spec.md:128`).

## REQ-018 — Perform a signed-in UI sweep of every screen for every role during analysis

| Field | Value |
|---|---|
| Type | functional |
| Priority | high |
| Status | proposed |
| Business value | The developer reports "a lot of UI based issues"; a full sweep lists them before tests are written |
| Verification method | inspection |
| Dependencies | REQ-003, REQ-004, REQ-005 |
| Risks | The sweep may write data while opening dialogs; screens behind missing migrations will look broken (FACT-2) |

**Description:** During analysis (DEC-2), sign in to the local stack as each role persona and the alumni persona. Visit every
reachable screen and open the dialogs and sheets behind its primary actions. Check each against REQ-019 to REQ-024.

**Source:** Developer request; DEC-2.

**Functional expectations:**
- Each (persona, reachable route) pair is captured at each viewport in scope (REQ-020) and in each theme in scope (Q-03).
- Each capture has a checklist result: pass, or the IDs of the issues found.
- Any data the sweep writes is reset afterwards (REQ-005).

**Acceptance criteria:**
- AC-1: Given the five role personas plus an alumni persona, when the sweep finishes, then every (persona, reachable route) pair has a screenshot and a checklist result.
- AC-2: Given the sweep results, when they are reviewed, then every observed UI defect has an issue entry with its screenshot attached.
- AC-3: Given the analysis stage, when it closes, then the sweep results exist before any E2E test is implemented.

## REQ-019 — Verify loading, empty and error states on every query-driven screen

| Field | Value |
|---|---|
| Type | functional |
| Priority | high |
| Status | proposed |
| Business value | Screens that show "All caught up" while loading or after a failure mislead approvers and employees |
| Verification method | test |
| Dependencies | REQ-002, REQ-018 |
| Risks | Simulating slow or failed requests needs network control, which REQ-002 permits only here |

**Description:** Every query-driven screen shows a loading state while loading, an error state on failure, and an empty
state only when there really is no data.

**Source:** `spec.md:279`; `spec.md:363`; `.scratch/internal-hrms/phase6-brief.md:12`.

**Functional expectations:**
- Each query-driven screen is checked in three conditions: slow response, failed response, no records.

**Acceptance criteria:**
- AC-1: Given a query-driven screen whose data request is delayed, when the screen renders, then a loading state is shown, and no empty-state message such as "All caught up" appears before the data arrives.
- AC-2: Given the data request fails, when the screen renders, then an error message is shown instead of an empty state.
- AC-3: Given a persona with no records for that screen, when it loads, then an empty state is shown.

## REQ-020 — Verify responsive layout at mobile, tablet and desktop widths

| Field | Value |
|---|---|
| Type | non-functional |
| Priority | high |
| Status | proposed |
| Business value | Employees use the app daily on phones; approvers and HR use tablets and desktops |
| Verification method | test |
| Dependencies | REQ-018 |
| Risks | Exact widths, browsers and themes are not stated (Q-03) |

**Description:** Every screen is checked at a mobile width, a tablet width between 768 and 1023 px, and a desktop width of at
least 1024 px.

**Source:** `CONTEXT.md:291-297`; `README.md:111-113`.

**Functional expectations:**
- Navigation, overflow, clipping, sticky headers and the documented tablet degradations are checked at each width.

**Acceptance criteria:**
- AC-1: Given any screen at a width from 768 to 1023 px, when it renders, then the header shows the drawer trigger, shows no desktop links, and does not wrap to a second line.
- AC-2: Given any screen at 1024 px or wider, when it renders, then desktop navigation is shown on a single line.
- AC-3: Given any screen at the mobile width, when it renders, then the page body has no horizontal scroll outside data tables, and no text or control is clipped or overlapping.
- AC-4: Given Report below 1024 px, when an employee cell is tapped, then a full-month inspection drawer opens, with touch targets of at least 44 px (`CONTEXT.md:297`).
- AC-5: Given Payroll Runs below 1024 px, when it renders, then past runs appear as a horizontally scrollable strip above the active run (`CONTEXT.md:296`).

## REQ-021 — Verify accessibility of every signed-in screen

| Field | Value |
|---|---|
| Type | non-functional |
| Priority | high |
| Status | proposed |
| Business value | The design system sets an accessibility floor, and the developer reports UI issues |
| Verification method | test |
| Dependencies | REQ-002, REQ-018 |
| Risks | Scanning a loading skeleton gives false passes (see the note at `playwright.config.ts:10-12`) |

**Description:** Every screen reachable by each persona is scanned with seeded data loaded, and keyboard focus is checked.
The bar is the project's existing scan configuration and budget (target: Q-07).

**Source:** `tests/a11y/accessibility.spec.ts:135-136`; `docs/ci-budgets.md:25`; `CONTEXT.md:280`, `:287`, `:306-309`.

**Functional expectations:**
- Scans run only after the screen's data has rendered.
- Every violation, of any impact, is recorded as an issue.

**Acceptance criteria:**
- AC-1: Given each screen reachable by each persona, with data loaded, when an axe scan runs with tags wcag2a, wcag2aa, wcag21a and wcag21aa, then it finds 0 critical and 0 serious violations.
- AC-2: Given keyboard-only navigation, when focus moves through a screen's interactive elements, then each shows a visible focus indicator, inset inside dense table cells (`CONTEXT.md:308-309`).
- AC-3: Given any status chip, when it is inspected, then the status is conveyed by a text label and not by colour alone (`CONTEXT.md:280`).

## REQ-022 — Verify design-system conformance on every screen

| Field | Value |
|---|---|
| Type | non-functional |
| Priority | medium |
| Status | proposed |
| Business value | Visual inconsistency is a large part of the reported UI issues; CONTEXT.md defines the target |
| Verification method | inspection |
| Dependencies | REQ-018 |
| Risks | Some rules can be checked automatically through computed styles; others need visual review |

**Description:** Each screen is checked against the design-system rules in `CONTEXT.md:233-304`.

**Source:** `CONTEXT.md:235-304`; `CONTEXT.md:362`; `spec.md:299`.

**Functional expectations:**
- Shadows, radius, gradients, status chips, typography, missing-date glyphs, motion, dark-mode fills and the role badge are checked.

**Acceptance criteria:**
- AC-1: Given any in-page panel, table or card, when its computed style is inspected, then it has no drop shadow, and overlays use at most `shadow-sm` (`CONTEXT.md:240`).
- AC-2: Given any element, when inspected, then it has no decorative gradient and no corner radius above 6 px, and no status renders as a pill (`CONTEXT.md:241-242`, `:270`).
- AC-3: Given any table status column, when inspected, then every value renders as a status chip, with no raw text mixed in (`CONTEXT.md:271`).
- AC-4: Given any page title, section header, body text and caption, when inspected, then each uses the four-step type scale (`CONTEXT.md:246-251`).
- AC-5: Given a monthly attendance grid, when a past working day has no entry, then it shows a muted glyph rather than a blank cell (`CONTEXT.md:281`).
- AC-6: Given the dark theme, when attendance cells and sticky headers render, then cells use translucent fills and sticky headers and frozen columns are fully opaque (`CONTEXT.md:288-289`).
- AC-7: Given any role, when a page renders, then the palette is the same for every role, and an elevated role is shown only by a quiet badge beside the title (`CONTEXT.md:362`).

## REQ-023 — Verify user-facing copy rules on every screen

| Field | Value |
|---|---|
| Type | non-functional |
| Priority | medium |
| Status | proposed |
| Business value | Mixed product names, AI wording and jargon are visible UI issues that the spec already calls out |
| Verification method | test |
| Dependencies | REQ-018 |
| Risks | Text scans can miss copy that only appears in toasts or dialogs unless those are triggered |

**Description:** Visible text, including toasts and dialogs, follows the spec's copy rules and CONTEXT's microcopy conventions.

**Source:** `spec.md:101-113`; `spec.md:289-297`; `CONTEXT.md:317-328`; `.scratch/internal-hrms/phase6-brief.md:12`.

**Functional expectations:**
- Product name, AI wording, jargon, verb-matched confirmations, password rules and internal-only items are checked.

**Acceptance criteria:**
- AC-1: Given any screen, when its visible text is scanned, then the product is named only "CheckInDaily", never "Attendance Tracker" or "Attendance & Payroll".
- AC-2: Given any screen or toast, when scanned, then it contains no "Automated", "smart" or AI wording, no Sparkles icon, no emoji and no fake live pulse (`spec.md:101-113`).
- AC-3: Given any screen, when scanned, then it does not use "route", "Stage N", "blocker" or scheduler internals such as `pg_cron` (`CONTEXT.md:318-321`).
- AC-4: Given each action listed at `CONTEXT.md:324-328`, when it succeeds, then the confirmation uses the same verb as the button.
- AC-5: Given every page, when its head is inspected, then it is marked `noindex` (`spec.md:291`).

## REQ-024 — Verify click-count budgets for core jobs

| Field | Value |
|---|---|
| Type | non-functional |
| Priority | medium |
| Status | proposed |
| Business value | The spec sets action budgets for daily jobs; going over them is a UX defect |
| Verification method | test |
| Dependencies | REQ-009, REQ-010, REQ-015 |
| Risks | The budget selectors in `docs/ci-budgets.md` may no longer match the UI |

**Description:** The E2E journeys count user actions for each budgeted job.

**Source:** `spec.md:272-275`; `docs/ci-budgets.md:74-83`.

**Functional expectations:**
- Each job's action count is recorded in the report, and any job over budget becomes an issue.

**Acceptance criteria:**
- AC-1: Given an unmarked employee on Home, when they check in, then it takes 1 action.
- AC-2: Given Home, when an employee applies for leave, then it takes at most 3 actions.
- AC-3: Given an approver with one pending request, when they approve it, then it takes 1 action and an undo is offered for 5 seconds.
- AC-4: Given an approver and a missing day, when they fix it on the attendance calendar, then it takes at most 3 actions.
- AC-5: Given HR with no items requiring attention, when they take a run from draft to finalized, then it takes at most 5 actions.
- AC-6: Given a team lead with unmarked members, when they bulk mark, then it takes at most 3 actions, with a confirmation listing who and which code.

## REQ-025 — Record every defect found in an issue inventory

| Field | Value |
|---|---|
| Type | functional |
| Priority | critical |
| Status | proposed |
| Business value | The developer asked to "ensure all issues were listed to be resolved" |
| Verification method | inspection |
| Dependencies | REQ-001, REQ-018 |
| Risks | Whether this initiative also fixes the issues is not stated (Q-02); duplicates across sources inflate the list |

**Description:** Every defect from E2E failures, the UI sweep, accessibility scans, the permission matrix and source conflicts
is recorded in the project's local markdown issue tracker, one file per issue, starting at `Status: needs-triage`. The
spec's known-defect lists are re-verified, not copied.

**Source:** Developer request; `docs/agents/issue-tracker.md:7-10`; `docs/agents/triage-labels.md:7-11`; `spec.md:40-79`.

**Functional expectations:**
- Categories: functional; data/seed; permission/security; pay and balance correctness; UI layout; responsiveness; page states; accessibility; design-system consistency; copy; action budget; documentation divergence.
- Each issue has exactly one primary category.
- Duplicates are merged and cross-referenced.

**Acceptance criteria:**
- AC-1: Given a seeded E2E test that fails because of the app, when the run is triaged, then an issue file exists and the test references its ID.
- AC-2: Given each item B1–B4, S1–S10 and L1–L12 in `spec.md:40-79`, when the inventory is reviewed, then each has a verification result (reproduced, not reproduced, or not testable with a reason), and every reproduced item has an issue.
- AC-3: Given conflicts C-1 to C-10 in this file, when the inventory is reviewed, then each has a documentation or data issue.
- AC-4: Given the UI sweep results, when the inventory is reviewed, then every failed checklist item links to an issue.
- AC-5: Given the inventory, when it is filtered by any category above, then the filter returns that category's issues.

## REQ-026 — Make each issue reproducible and traceable

| Field | Value |
|---|---|
| Type | functional |
| Priority | high |
| Status | proposed |
| Business value | An issue that cannot be reproduced on seeded data cannot be resolved or verified |
| Verification method | inspection |
| Dependencies | REQ-025, REQ-005 |
| Risks | The severity scale is not defined (Q-05) |

**Description:** Each issue file has the fields a developer needs to reproduce it from a freshly seeded local stack.

**Source:** Developer request; `docs/agents/issue-tracker.md:7-11`.

**Functional expectations:**
- Fields: ID, title, category, severity, role(s), persona (name and email only), flow ID, route, viewport and theme, steps from a fresh seed, expected result with source citation, actual result, evidence (screenshot or trace path), related REQ and test IDs, status.

**Acceptance criteria:**
- AC-1: Given any issue, when a reviewer follows its steps on a freshly seeded local stack, then the actual result is reproduced, or the issue is marked intermittent with the observed rate.
- AC-2: Given any issue, when it is inspected, then every field listed above is filled, and the expected result cites a document line, a requirement or an owner decision.
- AC-3: Given all issues and test reports, when they are searched for the seeded password or any key, then none is found.

## REQ-027 — Maintain a flow-to-test-to-issue coverage matrix

| Field | Value |
|---|---|
| Type | functional |
| Priority | medium |
| Status | proposed |
| Business value | Shows the developer which flows are covered, which fail, and why some cannot be tested yet |
| Verification method | inspection |
| Dependencies | REQ-001, REQ-025 |
| Risks | The matrix goes stale if it is not updated with each run |

**Description:** A matrix links each flow ID to its tests per role, the latest result and the linked issues.

**Source:** Developer request ("find all the userflows and create the end to end test for all the roles").

**Functional expectations:**
- Each flow without a test carries a reason (for example, blocked by Q-01 or FACT-2).

**Acceptance criteria:**
- AC-1: Given the matrix, when any flow ID is looked up, then it shows the covering tests per role, the latest result and the linked issues, or a reason for no test.
- AC-2: Given any test in REQ-008 to REQ-017, when it is looked up, then it maps to at least one flow ID.

## REQ-028 — Run all seeded suites locally with one command and produce a report

| Field | Value |
|---|---|
| Type | non-functional |
| Priority | high |
| Status | proposed |
| Business value | Suites run locally by owner decision (OD-2), so the developer needs one repeatable command |
| Verification method | demo |
| Dependencies | REQ-003, REQ-004, REQ-005 |
| Risks | A long serial run may tempt people to skip the reset |

**Description:** One documented command runs pre-flight, reset, the seeded E2E suites and the accessibility and UI checks, then
writes a report grouped by role and flow. GitHub CI is not changed.

**Source:** OD-2; `package.json:19-27`; `playwright.config.ts:25-28`.

**Functional expectations:**
- The command fails fast on a pre-flight failure (REQ-003, REQ-004).
- The report lists results per role and flow ID, with action counts (REQ-024).

**Acceptance criteria:**
- AC-1: Given a machine with the local Docker stack running, when the documented command runs, then pre-flight, reset and every seeded suite execute, and an HTML report is written.
- AC-2: Given the GitHub CI workflow after this work, when it is inspected, then it still runs only lint, typecheck and build.
- AC-3: Given the report, when it is opened, then results are grouped by role and flow ID.

## REQ-029 — Resolve the blocker and major issues in the issue inventory

| Field | Value |
|---|---|
| Type | functional |
| Priority | high |
| Status | approved |
| Business value | The developer reports many UI issues and asked that every issue be listed to be resolved; blockers and majors are fixed in this initiative (Q-02) |
| Verification method | test |
| Dependencies | REQ-025; seeded suites REQ-008..REQ-017 as regression cover |
| Risks | Admin permission changes (Q-16) and seed changes are P2 and need approval at plan time |

**Description:** Fix every issue rated blocker or major in `engineering/issue-inventory.md` (2 blockers, 17 majors as of
2026-10-30), including the admin role changes decided in Q-16. Minor and cosmetic issues are filed as `.scratch/` issue files
with triage labels and are not fixed here.

**Source:** Developer answers Q-02 and Q-16 (2026-10-30); `engineering/issue-inventory.md`.

**Acceptance criteria:**
- AC-1: Given the issue inventory, when this work completes, then each blocker and major issue is marked fixed with a linked commit and a seeded E2E or integration test that fails before the fix and passes after it, or is explicitly deferred by the developer.
- AC-2: Given a clean local stack, when `bun run seed` runs twice in a row, then both runs succeed and every seeded persona can sign in (ISS-01..ISS-04).
- AC-3: Given each seeded persona, when any signed-in screen loads, then the local API returns no 4xx/5xx for reads the screen needs (UIS-01, UIS-02).
- AC-4: Given an admin-only fixture persona, when it navigates, then it reaches settings, system health and data retention, can use self-service, and can confirm F&F as second person (Q-16).
- AC-5: Given every minor and cosmetic issue, when this work completes, then each exists as a `.scratch/` issue file with a triage label.

## Open questions

Q-01 to Q-04, Q-06 and Q-12 are the questions put to the developer in the analyst report.

| ID | Question | Impacts | Asked | Answer | Status |
|---|---|---|---|---|---|
| Q-01 | No admin-only user and no second HR/Admin user are seeded (FACT-1), but D11 requires a second person to confirm. May the tests add supplementary personas to the local DB: an admin-only user, a second HR user and optionally a multi-role user? | REQ-013, REQ-015, REQ-016, REQ-017 | 2026-10-30 | Developer 2026-10-30: **yes** — add an idempotent test-fixture seed with an admin-only user and a second HR user (kirotech.in), removed by rollback. (Recommended default was the same.) | answered |
| Q-02 | Is fixing the listed issues in scope, or only finding, listing and triaging them? | REQ-025, REQ-026 | 2026-10-30 | Developer 2026-10-30: **tests + fix blockers and majors**. Seed/env blockers and the 17 major issues in `issue-inventory.md` are fixed (REQ-029); minor and cosmetic issues are filed under `.scratch/` for later. | answered |
| Q-03 | Which browsers, viewport widths and themes should the UI checks cover? | REQ-018, REQ-020, REQ-021, REQ-022 | 2026-10-30 | Recommended: Chromium only (as configured) at 390 px, 820 px and 1440 px wide; sweep in light and dark themes; E2E in light only. | open |
| Q-04 | Where the seed or guide conflicts with the spec and owner decisions (C-1 to C-10), should tests assert the spec and log the seed or guide as defects? | REQ-001, REQ-014, REQ-015, REQ-016, REQ-025 | 2026-10-30 | Recommended: yes; `spec.md` §5–§8 and the owner decisions are the expected behaviour. | open |
| Q-05 | What severity scale do issues use? | REQ-026 | 2026-10-30 | Recommended: blocker (flow cannot finish, or a data/permission leak), major (wrong result, workaround exists), minor (UI defect with correct data), cosmetic. | open |
| Q-06 | What happens to the mock-based specs `tests/e2e/01-10`? | REQ-002, REQ-028 | 2026-10-30 | Recommended: keep them as a separate fast project; add the seeded suites as a new directory and Playwright project; neither replaces the other without review. | open |
| Q-07 | Is the existing axe bar (WCAG 2.1 A/AA tags, 0 critical/serious) the accessibility target for all signed-in screens? | REQ-021 | 2026-10-30 | Recommended: yes; moderate and minor violations are logged as lower-severity issues. | open |
| Q-08 | Only Harish Pillai has a seeded published payslip. How do active employees get payslips to view? | REQ-009, REQ-015 | 2026-10-30 | Recommended: run the employee payslip checks after the payroll test publishes a run, in the same serial group. | open |
| Q-09 | Can Meenakshi Sundaram (seeded `pending`, no first login) sign in with the seeded credentials, and should she be the first-login test persona? | REQ-008, REQ-010 | 2026-10-30 | Recommended: use her only for the first-login test, in a serial group; use the other three leads for team-lead flows. | open |
| Q-10 | How do tests get persona passwords? | REQ-002, REQ-026 | 2026-10-30 | Recommended: from a locally set environment variable, never written into test files or reports. | open |
| Q-11 | How should tests control time for timeouts, the idle timeout, the alumni window and the last working day? | REQ-006, REQ-008, REQ-014, REQ-016 | 2026-10-30 | Recommended: the Playwright clock for browser timers, plus calling the local scheduled-job routes (`src/routes/api/public/cron/*`) for server jobs; never change the DB server clock. | open |
| Q-12 | Should the reset be a full rebuild of the local stack plus seed, or `seed:rollback` plus `seed`? Audit logs are append-only, and rollback leaves rows created by tests. | REQ-005 | 2026-10-30 | Recommended: full rebuild from migrations 0000–0098 plus seed before each full run; rollback plus seed only for quick partial runs. | open |
| Q-13 | The request states no priorities. Are the proposed priorities acceptable? | All | 2026-10-30 | Recommended: accept as proposed (critical: REQ-002, REQ-003, REQ-017, REQ-025). | open |
| Q-14 | Does "check in all the aspects" mean "check all aspects", or only the check-in feature? | REQ-001 | 2026-10-30 | Recommended: "check all aspects". | open |
| Q-15 | No seeded alumni is inside a 90-day window (Harish Pillai settled 2026-06-30). How is the in-window alumni view tested? | REQ-016 | 2026-10-30 | Recommended: use the alumni created by the F&F test (REQ-016 AC-3) for the in-window case, and Harish Pillai for the expired case once the seed window is aligned to 90 days. | open |
| Q-16 | Admin role today cannot reach settings, system health or data retention, has no self-service permissions and lacks `fnf.settle` (ISS-10/11/12, C-10). Follow spec §4.3 or keep admin minimal? | REQ-013, REQ-015, REQ-016, REQ-017 | 2026-10-30 | Developer 2026-10-30: **follow spec §4.3** — admin gets settings, system health, retention, F&F second-person and self-service; tests assert that. | answered |
