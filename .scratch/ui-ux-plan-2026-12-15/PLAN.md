# CheckInDaily: UI/UX audit and improvement plan

Date: 15 Dec 2026 · Status: **plan only, no code changed, waiting for approval**
Scope: the whole web app, all roles. UI, layout, navigation, states, accessibility. No backend, permission, or data changes.

Source labels: **[code]** = read in the source files. **[earlier audit]** = taken from `.scratch/audit-2026-12-14/REPORT.md` (IDs FE-01 to FE-13 reused). **[browser]** = not done yet, see section 0.

---

## 0. What was verified and what was not

| Check | Result |
|---|---|
| Read-only discovery of routes, roles, nav, shared components, styles | Done |
| Existing accessibility suite (`bun run test:a11y`), no env | Crashed at start: no Supabase env variables |
| Same suite with placeholder local URLs (no hosted project touched) | **Not a valid baseline.** 52 tests failed. Most failed on the fixture's "page logged an error" guard (the page could not reach its backend), not on axe findings. One keyboard focus check failed. No axe result was produced. |
| Browser walk-through of role journeys | **Not done.** The app needs a backend. The repo's supported local path is Docker plus `supabase start` (`docs/runbooks/local-e2e.md`). Docker is not installed on this machine. |
| Figma | Connected, but no design file was given. Not used. |

So this plan is a **code-level audit**. Browser findings come in step 0 of the implementation.

---

## 1. App map

### 1.1 Stack [code]

- TanStack Start 1.x on React 19, built with Vite 8, deployed to Vercel (`package.json`, `vite.config.ts`).
- TanStack Router (file routes in `src/routes/`) and TanStack Query (server state, no route loaders).
- Tailwind CSS v4, theme tokens in `src/styles.css`, dark mode by class.
- Radix primitives wrapped as shadcn-style components in `src/components/ui/`, styled with `cva`, icons from lucide.
- Toasts (sonner), command palette (cmdk), Excel export (exceljs).
- Supabase for auth, Postgres with row-level security, and file storage. Migrations are hand-applied SQL.
- Tests: Bun unit tests (many read source files as text), Playwright e2e and axe accessibility specs, fast-check for money logic.

### 1.2 Roles [code: `src/lib/roles.ts`, `src/lib/nav.ts`, `src/lib/permissions.ts`]

| Role (system name) | Shown as (default) | What they add to the app |
|---|---|---|
| employee | Employee | Home, Attendance, Requests, Payslips, Documents, Me hub (tax, reimbursements, holidays, profile, two-step sign-in) |
| team_lead | Team Lead | + Approvals, Team hub (attendance report, work hours, onboarding checklist), people they lead |
| manager | Manager | + Approvals, Team hub, People (managed teams) |
| hr_admin | HR | + People, Policies, Payroll, most of Admin; the main operating role |
| admin | Admin | Roles & access, org settings, data retention, system health, audit log, go-live. Confirm-only on payroll publish and F&F settlement. |

Extra states the audit must cover (not in the five roles):

- **Skip-level overrider**: a person who sees the approvals inbox without the usual grant (`skipLevel` in `nav.ts`).
- **Former employee** (`isSettledAlumni`): only the Former employee vault, payslips, documents and profile. Alumni label is "Former employee vault".
- **Signed out**: `/auth`, `/set-password`, `/mfa`. These pages sit outside the app shell.
- Role names can be renamed per company (`display_aliases`). Copy must never hard-code "Manager" or "HR".

### 1.3 Screens [code]

About 45 signed-in routes under `src/routes/_authenticated/`, plus 5 public ones. Grouped the way the menu groups them:

| Menu group | Screens |
|---|---|
| Primary bar | Home, Attendance (`/mark`), Requests, Approvals, Payslips, Documents |
| Me | Tax declaration, Reimbursements, Holidays, My profile, Two-step sign-in |
| Team | Attendance report, Work hours, Onboarding checklist |
| People | Directory, Onboard employee, Bulk onboarding, Opening leave balances, Offboarding and F&F, Assets, Employee documents, HR letters, HR reports |
| Payroll | Payroll runs, Bulk salaries, Pilot reconciliation |
| Policies | Shifts/leave/exit policy, Approval steps, Locations, Attendance codes, Salary rules |
| Admin | Roles & access, Organization settings, Data retention, Data requests, System health, Audit log, Go-live readiness |
| Other | Settings hub, Notifications, command palette (Ctrl/⌘K), Leave sheet (one shared sheet for all leave requests), notification bell, employee profile dialog |

### 1.4 Integrated workflows (hand-offs between roles) [code]

| # | Workflow | Steps across roles |
|---|---|---|
| W1 | Leave | Employee requests (sheet, from anywhere) → approval chain (team lead, manager, skip-level, HR) → approve, reject, batch or approve-all → notification → balance updated. Withdrawal of approved leave. |
| W2 | Attendance and check-in | Employee checks in and out on Home (also Attendance) → auto check-out banner → regularisation request → approver decides, or HR/team lead edits the report grid directly |
| W3 | Reimbursements | Employee claims → approver section → included in payroll → employee sees status |
| W4 | Onboarding | HR onboards or bulk-uploads → employee sets password → sets up two-step sign-in → onboarding checklist → probation review |
| W5 | Payroll | HR creates run → calculates → finalises (reversible) → publishes (permanent, typed confirmation) → payslips to employee, bank batch, pilot reconciliation |
| W6 | Tax declaration | Employee declares → HR verifies proofs → TDS in payroll → Form 16 download |
| W7 | Offboarding and F&F | HR initiates → department clearances → settlement (Admin confirm-only) → Former employee vault |
| W8 | Access changes | HR or Admin changes role or teams (dialog, two-step sign-in, audit log, notification) |
| W9 | Notifications and feedback | Bell and notifications page, notify dialog, toasts, offline banner, idle sign-out warning |
| W10 | Letters, documents, balances import | HR issues letters, tracks document expiry, imports opening balances |
| W11 | Data requests and retention | HR handles personal data requests; retention purge (irreversible, hard gate) |

---

## 2. Findings

Severity: **High** = blocks or confuses a daily task, or risks an accessibility failure. **Medium** = inconsistent or slower than it should be. **Low** = polish.

### 2.1 Cross-cutting (affects every role)

| ID | Sev | Finding | Evidence | Source |
|---|---|---|---|---|
| X-01 | High | **No real type scale.** `text-xs` (and 10–11px utilities) appear 1,072 times across 165 files. Small text is the default for body, labels, tables and buttons, which hurts reading on phones and for older eyes. | grep count | [code] |
| X-02 | High | **Page titles are the same size as body text.** The page `h1` is `text-base`. | `AppShell.tsx:679` | [code] |
| X-03 | High | **Accessibility baseline is unknown.** The axe suite exists (desktop, dark mode, phone 360px) but cannot run without a backend. | section 0 | [code] |
| X-04 | Medium | **Containers are hand-built.** The shared `Panel` is imported in one file only (`GoLiveScreen`). Screens style their own cards and sections. | grep | [code] |
| X-05 | Medium | **Loading states are inconsistent.** A shared `LoadingState` exists, but the literal text "Loading..." appears 10 times across 8 files (codes, route guard, organization settings, MFA, salary revision, previous-employer card). | grep, `loading-state.tsx` | [code] |
| X-06 | Medium | **Error and empty states are not on every screen.** 12 route files have no error state of their own (approvals, assets, audit log, data requests, data retention, go-live, HR reports, letters, pilot reconciliation, policies, settings, work hours). Child components may cover it; not checked per screen. | FE-03 | [earlier audit] |
| X-07 | Medium | **Wide tables overflow on phones.** Six places use a plain wide table rather than the shared `DataTableFrame`. | FE-05 | [earlier audit] |
| X-08 | Medium | **Raw HTML tables and checkboxes** instead of the design-system ones (in the scheduled jobs panel, team block, reject dialog). The team block select-all may have no accessible name. | FE-06, FE-07 | [earlier audit] |
| X-09 | Medium | **Several confirmation patterns.** The app has a confirm dialog, direct alert dialogs, and an "undo" idea from the ux-performance ADR. Nothing says which to use when. | ADR 0030 §7, `ConfirmDialog.tsx`, `AppShell.tsx` sign-out | [code] |
| X-10 | Medium | **Header is crowded.** Search, shift badge, name and role, theme, bell and sign-out sit in one bar; the role label is a raw join of role names ("Team Lead, Manager"). | `AppShell.tsx:568-624` | [code] |
| X-11 | Medium | **Navigation breakpoint drift.** The ADR says desktop navigation starts at 1024px; the code uses 1280px. | ADR 0030 §2; `AppShell.tsx:435,474` | [code] |
| X-12 | Medium | **Holidays location drift.** The ADR moves Holidays under Policies with a link from Attendance. The code files it under the Me hub. | ADR 0030 §2; `nav.ts:200-207` | [code] |
| X-13 | Medium | **Inline styles and hex colours in 17 files** (37 matches). Raw Tailwind palette colours: none (good). | grep | [code] |
| X-14 | Medium | **Attendance-code colours are chosen by HR** (data), so their contrast is not controlled by the design. Needs a contrast check at input time. | `/codes` route, CONVENTIONS.md | [code] |
| X-15 | Low | **Mixed date and time formats** (one 24-hour en-GB place). | FE-10 | [earlier audit] |
| X-16 | Low | **Theme follows the system setting by default**, which can flash the wrong theme on load. | `ThemeToggle.tsx:26`, FE-08 | [code] |
| X-17 | Low | **Offline state** is shown only in the shell. | FE-04 | [earlier audit] |
| X-18 | Low | **Oversized files** make UI changes risky: `AppShell.tsx` (906 lines), `DeclarationForm.tsx`, `PayslipTable.tsx`, `payroll-runs.tsx`, `CockpitHome.tsx`. | FE-12 | [earlier audit] |

Strengths to keep (so the redesign does not undo them): global `:focus-visible` ring and inset focus in tables, reduced-motion handling, 44px touch targets on small screens, a single leave sheet, the command palette, a clear idle sign-out warning with spoken announcements, and no raw Tailwind palette colours.

### 2.2 By role

| Role | Journey | Finding | Sev | Source |
|---|---|---|---|---|
| Employee | Check in and out (Home, Attendance) | Two places show the same check-in state (header badge and Home). Journey not yet walked in a browser. | Medium | [code], [browser] pending |
| Employee | Request leave (sheet) | Shared sheet is the right pattern. Layout, balance and status not yet walked. | Low | [code] |
| Employee | Payslips and documents | `PayslipTable` (944 lines, 29 small-text uses) is dense; check at 360px for overflow. | Medium | [code], [browser] pending |
| Employee | Former employee vault | Vault has 19 small-text uses. Walk-through needed. | Medium | [code] |
| Employee | Sign-in, set password, two-step | These pages sit outside the app shell. Their type and button styles may differ from the rest; check for consistency. Two raw buttons in `auth.tsx`. | Medium | [code] |
| Team Lead / Manager | Approvals queue | No route-level error state. Batch and approve-all dialogs are dense. Keyboard path check failed in the test run. | High | FE-03 [earlier audit]; [code]; test run |
| Team Lead / Manager | Team attendance report | Report grid is wide; needs a responsive check. Wide-table overflow noted for team block. | Medium | FE-05, FE-06 [earlier audit] |
| Team Lead / Manager | Team block (home) | Raw table and checkbox; select-all may be unnamed. | Medium | FE-06, FE-07 [earlier audit] |
| HR | People directory | Table is dense; 7 small-text uses in the table and 9 in the filter bar. | Medium | [code] |
| HR | Offboarding and settlement | Settlement dialog has 27 small-text uses. Multi-step, high stakes, needs clear progress and confirmation. | High | [code] |
| HR | Payroll runs and publish | Publish gate is a typed confirmation (keep). Finalise is reversible. Needs the same state labels as elsewhere. | High | ADR 0030 §6; [code] |
| HR | Policies and salary rules | Wide policy tables overflow on phones. Salary-rule screen has 28 small-text uses in the PT section. | Medium | FE-05 [earlier audit]; [code] |
| HR | Data requests, retention | No route-level error state. Retention purge is irreversible. | Medium | FE-03 [earlier audit] |
| Admin | Roles & access | Permission matrix and grant history are wide tables that overflow on phones. | Medium | FE-05 [earlier audit] |
| Admin | System health | Health and performance tabs are dense (29 and 28 small-text uses). | Medium | [code] |
| Admin | Audit log | No route-level error state; table not on the shared frame. | Medium | FE-03 [earlier audit] |
| Admin | Go-live readiness | No route-level error state. | Low | FE-03 [earlier audit] |
| Skip-level | Approvals inbox | Same screen as team leads; check the skip-level section label is clear. | Low | [code] |

**Browser walk-through:** not done for any role. Every row marked "pending" must be checked at 360, 768 and 1280px in step 0.

---

## 3. Design direction

### 3.1 Principles

1. **Evolve, don't replace.** ADR 0030 keeps the visual language and rules out a new design system. This plan writes the existing system down and fills its gaps.
2. **Calm and institutional.** Neutral surfaces, one navy accent, hairline borders, almost no shadows. It is a payroll product, so trust comes from order.
3. **Every state is visible.** Each screen shows loading, empty, error and success through shared components, not ad-hoc text.
4. **One pattern per job.** Same status words, same confirmation tiers, same table frame, everywhere.
5. **Plain words, owner terms.** Use the owner's terms: Loss of Pay (LOP), Check in and Check out, Former employee, People. Role names come from the company's display aliases.

### 3.2 Visual direction (already in `src/styles.css`, to be kept)

- Canvas `#F8FAFC`, surface white, hairline `#E2E8F0`, ink `#0F172A`, muted ink (darkened for AA), anchor navy about `#1E3A8A`.
- 4px radius for controls, 1px hairlines, tabular numbers for money and dates.

### 3.3 Design tokens to add (proposal)

| Token | Value | Use |
|---|---|---|
| `text-page-title` | 20px / 28px, semibold | Page `h1` (replaces `text-base`) |
| `text-section` | 16px / 24px, semibold | Section headings inside a page |
| `text-body` | 14px / 20px | Default for forms, lists, buttons, table cells |
| `text-meta` | 12px / 16px, medium | Labels, table headers, badges, timestamps only |
| Minimum text size | 12px | Nothing below 12px (retires 10–11px utilities) |
| Spacing | 4px base; page padding 16px mobile, 24px desktop; section gap 24px; panel padding 16px | Consistent rhythm |
| Table row | 40px default, 32px dense (payroll and reports only) | Density by job |
| Radius | `md` 4px for controls, `lg` 6px for panels | Existing scale kept |
| Elevation | 1px border for panels; shadow only on popovers, sheets and dialogs | Less visual noise |
| Status colours | success, warning, info, destructive: solid for dots and icons, `-text` tokens for text on tints | Already in `styles.css`; rule: never raw palette colours |
| Motion | 150ms ease-out for state changes; none for data updates; reduced motion respected | Already in place |

### 3.4 Layout hierarchy

- Shell: header (brand, main links, one search control, one account area), mobile bottom bar (4 tabs plus a launcher), menu drawer.
- Page: title row (title plus at most one primary action), optional summary strip (stat row), then content in one panel or table frame.
- Width: "wide" for tables and dashboards, "narrow" for forms. Set in `nav.ts` only.
- Header rework (X-10): show the role label from aliases, not a raw join; group search and account; keep the shift badge.

### 3.5 Component inventory (exists, used, gap)

| Component | Exists at | Adoption | Gap / action |
|---|---|---|---|
| Button | `ui/button.tsx` | Widely used | Confirm small size is 14px on desktop, 44px on touch |
| Input, Select, Textarea, Label, Switch, ToggleGroup | `ui/*.tsx` | Widely used | None known |
| Checkbox | `ui/checkbox.tsx` | Some raw uses | Replace raw uses (X-08) |
| Dialog, Sheet, AlertDialog, DropdownMenu, Command | `ui/*.tsx` | Widely used | Document one rule for each |
| Confirm dialog | `ConfirmDialog.tsx` | Mixed with raw alert dialogs | Single confirmation pattern (X-09) |
| Table | `ui/table.tsx` | Mixed | Replace raw tables (X-08) |
| DataTableFrame | `ui/data-table-frame.tsx` | Under-used | Wrap every wide table (X-07) |
| ResponsiveList | `ui/responsive-list.tsx` | Not yet measured | Measure; use for phone cards |
| Panel | `ui/panel.tsx` | **One file** | Make the only container (X-04) |
| EmptyState | `ui/empty-state.tsx` | Not yet measured | Use on every list (X-06) |
| LoadingState | `ui/loading-state.tsx` | Literal "Loading..." in 8 files | Replace all (X-05) |
| QueryState, QueryErrorState, QueryEmptyState | `QueryState.tsx` and siblings | Partial | Wrap every screen's query (X-06) |
| StatusChip | `StatusChip.tsx` | Widely used | Single status vocabulary per state |
| StatRow | `ui/stat-row.tsx` | Used | Use for every summary strip |
| Badge, ShiftStatusBadge | `ui/badge.tsx`, `ui/shift-status-badge.tsx` | Used | Align colours with status tokens |
| Leave sheet | `leave/LeaveRequestSheet.tsx` | One host | Keep; model for other flows |
| AppShell, NavLink, command palette, notification bell, theme toggle | `AppShell.tsx` and siblings | In use | Header rework (X-10), breakpoint (X-11) |
| LiveAnnouncer, BackLink, AccessDenied, ErrorBoundary | `components/` | In use | None known |

### 3.6 Interaction and motion rules

- **Three confirmation tiers** (from ADR 0030 §7):
  - Reversible: act at once, show an undo toast for 5 seconds.
  - Consequential (for example, finalising a run): inline confirmation.
  - Irreversible (for example, publishing payroll, offboarding, retention purge): typed or hard confirmation. Never undoable.
- Every async action shows pending, success and failure through the same toast and inline pattern.
- Keyboard: every list and approval action reachable by keyboard; visible focus everywhere.
- Motion: short state transitions only; none for data refreshes; reduced motion respected.

### 3.7 Responsive rules

- Test widths: **360px** (phone, the existing mobile project), **768px** (tablet), **1280px** (laptop). Header links appear from 1280px (or 1024px if the owner picks the ADR value, see open question Q4).
- Wide tables: scroll inside the frame only, never the page. Under 768px, use `ResponsiveList` cards where the table has a clear primary column.
- Touch targets: 44px on small screens (already in `Button`).
- Bottom bar: 4 tabs plus launcher; the page content keeps bottom padding so nothing hides under it.

### 3.8 Accessibility requirements (WCAG 2.2 AA)

- Text contrast 4.5:1 (normal) and 3:1 (large or UI). Check every status colour in light and dark.
- Attendance code colours (HR-chosen): validate on save; warn if below 4.5:1 against both themes.
- Every form field has a visible label; errors are linked to the field and announced.
- Focus is never hidden; order follows reading order; no keyboard traps in sheets and dialogs.
- Tables have headers; checkboxes and selects have names.
- Automated check: axe through the existing Playwright suite must show zero serious or critical issues on every audited screen.

---

## 4. Role and workflow update matrix

Every role and every workflow, what changes, and which shared pieces it uses. Nothing is left on the old pattern.

### 4.1 Roles

| Role / state | Screens to migrate | What changes | Shared pieces |
|---|---|---|---|
| Employee | Home, Attendance, Requests, Payslips, Documents, Me hub, Profile, Notifications | Type scale, page titles, state components, payslip table on phone | Panel, DataTableFrame, EmptyState, LoadingState, QueryState, StatusChip, StatRow |
| Team Lead / Manager | Approvals, Team report, Work hours, Onboarding checklist, Team block on Home | Approval queue states and keyboard path, raw table and checkbox replaced, wide table frame | Table, Checkbox, DataTableFrame, QueryState, ConfirmDialog |
| Skip-level | Approvals inbox | Same as approver; check the skip-level section label | As approver |
| HR | People, Onboard, Bulk onboarding, Balances import, Offboarding, Assets, Documents, Letters, HR reports, Payroll runs, Bulk salaries, Pilot reconciliation, Policies, Salary rules, Holidays, Locations, Codes, Chains, Data requests, Retention | Biggest set. Wide tables framed, dense settlement and payroll screens use the three confirmation tiers, status vocabulary | All of section 3.5 |
| Admin | Roles & access, Org settings, Data retention, Audit log, System health, Go-live | Permission matrix framed for phones, error states, health tabs use StatRow and StatusChip | DataTableFrame, QueryState, StatRow, StatusChip |
| Former employee | Vault, payslips, documents, profile | Same shell, reduced nav, vault copy | Panel, EmptyState |
| Signed out | Sign in, set password, two-step sign-in | Match type scale and button styles; check layout at 360px | Button, Input, Label |

### 4.2 Workflows

| Workflow | What changes | Shared pieces |
|---|---|---|
| W1 Leave | Sheet stays; approval queue states, batch and approve-all use the confirmation tiers; balance shown with StatRow | LeaveRequestSheet, ConfirmDialog, StatRow, StatusChip |
| W2 Attendance and check-in | One check-in state shown in one place per screen; regularisation requests use the same queue as leave | ShiftStatusBadge, StatusChip, Panel |
| W3 Reimbursements | Claim status vocabulary; approver section matches queue | StatusChip, Table, EmptyState |
| W4 Onboarding | Checklist states; bulk upload results use ResponsiveList on phones | ResponsiveList, Progress, StatusChip |
| W5 Payroll | Finalise is inline confirmation; publish keeps typed gate; draft runs can be deleted; dense payslip table | ConfirmDialog, StatusChip, DataTableFrame |
| W6 Tax declaration | Form sections use Panel and section headings; proof status uses StatusChip | Panel, Input, StatusChip |
| W7 Offboarding and F&F | Multi-step progress shown at the top; settlement uses the irreversible tier | Progress, ConfirmDialog, StatusChip |
| W8 Access changes | Role change dialog and permission matrix framed; the two-step step looks the same everywhere | Dialog, DataTableFrame, Checkbox |
| W9 Notifications | Bell, page and toasts use one state model; offline banner moves into shared layout | NotificationBell, sonner, LiveAnnouncer |
| W10 Letters, documents, balances import | Preview tables framed; expiry chips use status tokens | DataTableFrame, StatusChip |
| W11 Data requests and retention | Irreversible tier; error states | ConfirmDialog (hard), QueryState |

---

## 5. Implementation steps

Effort: S = under a day, M = a few days, L = a week or more. Each slice owns its own files; see section 5.2.

| Step | What | Depends on | Effort | Can run in parallel |
|---|---|---|---|---|
| 0 | **Make the test harness valid.** Install Docker and run the local Supabase stack, or give the a11y and e2e specs a complete mock. Capture a true baseline of axe results and screenshots at 360, 768, 1280 for each role. | none | M | with step 1 |
| 1 | **Write the design spec.** Put the tokens, type scale, spacing, status mapping and confirmation tiers in `styles.css` header and `docs/design/DESIGN.md`. Confirm against section 3. | 0 (for baseline numbers) | S | with step 0 |
| 2 | **Type and token pass.** Retire 10–11px utilities, set page title size, add text tokens. Global, no behaviour change. | 1 | M | no |
| 3 | **Core primitives.** Make `Panel` the only container; wire `LoadingState`, `EmptyState` and `QueryState` into list screens; one `ConfirmDialog` pattern; `DataTableFrame` around wide tables; replace raw tables and checkboxes. | 2 | M | no |
| 4 | **Shell.** Header rework (role label, grouped search and account), breakpoint decision (Q4), Holidays placement decision (Q4). | 3 | S–M | no |
| 5a | Employee slice: Home, Attendance, Requests, Payslips, Documents, Me, Profile, Notifications, Former employee vault | 4 | M | yes |
| 5b | Approver slice: Approvals, Team hub, Home team block, skip-level | 4 | M | yes |
| 5c | HR People slice: directory, onboarding, offboarding, assets, documents, letters, HR reports, balances import | 4 | L | yes |
| 5d | Payroll and tax slice: payroll runs, bulk salaries, pilot reconciliation, salary rules, tax declaration | 4 | L | yes |
| 5e | Policies and Admin slice: policies, chains, locations, codes, holidays, settings, roles & access, retention, data requests, system health, audit log, go-live | 4 | L | yes |
| 6 | **Sign-in pages.** Sign in, set password, two-step sign-in to the same type and button rules. | 4 | S | yes |
| 7 | **Cross-role consistency and responsive sweep.** Read every screen against the matrix; fix drift; run axe; check 360, 768, 1280; check asset budget (320 KB initial JS). | 5a–6 | M | no |
| 8 | **Tests added and run.** See section 6. | alongside each step | M | yes |

**Critical path:** 0 and 1 → 2 → 3 → 4 → (5a–5e and 6 in parallel) → 7.

Estimated total: about 3–4 weeks of focused work for one person; the slices can shorten it with parallel agents.

### 5.1 Branching and delivery

- Create a new branch from `main` after approval. The current branch `audit/remediation-2026-12-14` is a different audit with an untracked folder; do not build on it.
- Small reviewable commits per screen group. Commits use the repo's `type(scope): plain-English` style.
- Nothing merges to `main` without your yes. `main` deploys straight to production (AGENTS.md).
- No database migrations are planned. If one turns out to be needed, it stops and asks you first.

### 5.2 File ownership for parallel work

| Owner | Files |
|---|---|
| Lead (me) | `src/styles.css`, `src/components/ui/*`, `src/components/AppShell.tsx`, `src/lib/nav.ts`, shared components in `src/components/*.tsx`, `docs/design/` |
| Slice 5a | `src/routes/_authenticated/{home,mark,requests,my-payslips,my-documents,profile,notifications,tax-declaration,reimbursements,holidays}.tsx`, `src/features/home/**`, `src/features/attendance/**`, `src/components/home/**`, `src/components/leave/**`, `src/features/tax/**`, `src/features/reimbursements/**`, `src/features/payroll/components/PayslipTable.tsx` (payslip view only), `src/components/home/AlumniVault.tsx` |
| Slice 5b | `src/routes/_authenticated/{approvals,report,work-hours,onboarding-checklist}.tsx`, `src/features/approvals/**`, `src/features/reports/**`, `src/features/work-hours/**`, `src/features/onboarding/**` |
| Slice 5c | `src/routes/_authenticated/{employees*,onboard,balances-import,letters,hr-reports,documents,assets}.tsx`, `src/features/{employees,offboarding,assets,documents,letters,hr-reports,balances-import}/**` |
| Slice 5d | `src/routes/_authenticated/{payroll-runs,salary-rules,pilot-reconciliation}.tsx`, `src/features/{payroll,pilot-reconciliation,salary-rules}/**` |
| Slice 5e | `src/routes/_authenticated/{policies,chains,locations,codes,holidays,settings*,access,data-*,system-health,audit-log,go-live}.tsx`, `src/features/{access,settings,retention,system-health,audit-log,go-live,holidays,locations}/**`, `src/components/policies/**` |
| Slice 6 | `src/routes/{auth,set-password,mfa}.tsx` |

Rule: a slice may import shared components but may not edit them. A need for a shared change goes back to the lead.

---

## 6. Testing and acceptance criteria

### 6.1 Automated checks (run before each merge)

- `bun run typecheck` and `bun run typecheck:tests`.
- `bunx eslint src tests scripts` (scoped; the full `eslint .` hung in the earlier audit).
- `bun run test:unit`.
- `bun run build` and `bun run test:budgets`.
- `bun run test:a11y`, once step 0 gives a valid run. Zero serious or critical axe issues per screen.

### 6.2 Tests added for changed behaviour

- Unit tests for any new token or status mapping logic.
- Attendance-code contrast validator: unit tests for pass and fail cases.
- Playwright screenshot checks at 360, 768 and 1280 for each role's key journeys (below), in light and dark.
- Keep the existing text-matching unit tests green; search `tests/` for each file before moving or renaming it. `a11y-focus-and-touch-targets` must keep passing.

### 6.3 Acceptance per role

| Role | Journeys to pass at 360, 768, 1280 |
|---|---|
| Employee | Check in and out; apply for leave; view payslip; download a document; set up two-step sign-in |
| Team Lead / Manager | Approve one request and undo it; batch-approve; fix a missing attendance day; view team report |
| Skip-level | Open approvals inbox; decide one request |
| HR | Add an employee; bulk upload; start offboarding; create and finalise a payroll draft; publish with typed confirmation (test environment only) |
| Admin | Change a role with two-step sign-in; view audit log; check system health |
| Former employee | Open vault; download a payslip and Form 16 |
| Signed out | Sign in; set password; two-step sign-in |

Each journey passes when: every screen shows a loading, empty, error and success state from the shared components; no horizontal page scroll (tables scroll inside their frame); touch targets 44px on phones; keyboard reaches every action; axe is clean.

### 6.4 Acceptance for the whole product

- No screen uses literal "Loading..." text, raw palette colours, or text below 12px.
- Every wide table uses `DataTableFrame`.
- Every confirmation uses one of the three tiers.
- Role labels come from display aliases.
- The owner terms in section 3.1 appear unchanged.
- Initial JavaScript stays within the 320 KB budget.
- No change to permissions, data flows or money logic (verified by the existing unit tests).

---

## 7. Risks, open questions and assumptions

### 7.1 Risks

| # | Risk | Mitigation |
|---|---|---|
| R1 | Accessibility baseline is not valid until a backend runs (Docker missing). | Step 0. Until then, all accessibility claims are unverified. |
| R2 | About 100 of 236 unit tests read source text. Class and copy changes can break them, or keep a real bug passing. | Search `tests/` before each change; update tests only where behaviour, not text, is what they check. |
| R3 | The repo has no written design source: `CONTEXT.md`, `docs/AUDIT-LEDGER.md` and `.scratch/ux-performance-overhaul/spec.md` are referenced by ADR 0030 but do not exist. | Step 1 writes the design spec from `styles.css` and section 3. |
| R4 | Attendance-code colours come from HR's data, so a fixed palette cannot guarantee contrast. | Validate on save (X-14). |
| R5 | Payroll and money screens are dense by necessity. A visual change could slow the people who use them daily. | Keep dense rows for payroll and reports (section 3.3); test with a real user before release. |
| R6 | `main` deploys straight to production. | Slices merge only after your approval. |
| R7 | Security items from the earlier audit (SEC-01, DB-02, FE-02 CSP) touch the same screens. | Out of scope here. Flagged, not fixed. |
| R8 | `AppShell.tsx` (906 lines) and large screens are hard to change safely. | Lead owns shell edits; slices avoid shell files. |
| R9 | An earlier design-audit pass (9 Dec, per memory) already changed copy and screens. I have not found its write-up in the repo. | Check with you before step 3 whether that work is already complete. |

### 7.2 Open questions for you

| # | Question | Why it matters | My default |
|---|---|---|---|
| Q1 | **Keep the current navy, calm look, or change the brand?** | Changes tokens and every screen | Keep it (ADR 0030 says no rebrand) |
| Q2 | **Which roles come first?** | Sets the order of slices | HR, then approvers, then employees |
| Q3 | **Can we run the real local backend?** Install Docker and run `supabase start` on this machine, or accept a full mock of the backend for the accessibility checks. | Decides whether browser checks use real data | Install Docker (real data, closest to production) |
| Q4 | **Breakpoint and Holidays.** Use 1024px for header links (ADR) or keep 1280px (code)? Holidays under Policies (ADR) or under Me (code)? | Changes the header and the menu | Follow the ADR on both |

Also (no question needed unless you disagree): browser targets are the latest two versions of Chrome, Edge, Firefox and Safari, plus iOS Safari and Android Chrome. Minimum width 360px.

### 7.3 Assumptions

- UI only: no backend, permission, data-flow or money-logic changes. If a UI change needs one, I stop and ask.
- No new dependencies unless you approve them.
- No migrations.
- Copy follows the owner terms. Role names follow company display aliases.
- Figma is not used unless you give a design file.
- Parallel agents would use the cheaper model by default, with a larger model only where needed.

---

## 8. Parallel agents (your decision)

- **Audit by role, in parallel:** five agents, each reviews one role's screens against this plan and reports findings with file and line. Cheap, fast, no code changes.
- **Implementation by slice, in parallel:** after steps 0–4 are done, slices 5a–5e and step 6 run at the same time, each with the file ownership in section 5.2.
- Without parallel work the plan runs in sequence. It still works, and it takes longer.
