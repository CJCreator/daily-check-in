# CheckInDaily: design system and UX audit, and improvement plan

Audited 2026-12-09 on branch `worktree-onboarding-docs`. The audit read the source code. The app was
not run. Contrast values were **calculated**, not judged by eye.

Companion files in this folder:

| File | What it is |
|---|---|
| [`FINDINGS-REGISTER.md`](./FINDINGS-REGISTER.md) | All 190 findings, sorted by severity |
| [`FIGMA-RULES.md`](./FIGMA-RULES.md) | Rules for turning Figma designs into code in this repo |
| [`tokens/`](./tokens) | Design System v2 as DTCG token files, for importing as Figma variables |
| [`design-system.html`](./design-system.html) | Visual reference: tokens, components, all states, do/don't |

---

## 1. Summary

A sound, deliberate visual base (navy, hairlines, 4px radius, tabular numbers, dark mode, focus ring,
44px mobile targets) is applied inconsistently. There are no status colour tokens (437 raw palette
classes), 11px text appears 289 times, and status chips are built 4 ways. Real UX gaps exist,
including one critical settlement bug. 190 findings: 1 critical, 11 high, 102 medium, 76 low (after re-checking every high finding against the code; see §3).

| Dimension | Verdict |
|---|---|
| Layouts | Partially intact |
| Typography | Partially intact |
| Colour | Partially intact |
| Depth and surface | **Intact** |
| Components and states | Partially intact |
| Interaction and motion | **Intact** |
| UX principles | **Not intact** |
| Navigation and structure | Partially intact |
| Copy | Partially intact |
| Responsive | Partially intact |
| Accessibility | Partially intact |
| Polish and quality | Partially intact |

**Top 10 issues**

1. EMP-01: settlement dialog crashes or shows the previous employee's figures (fixed in PR #4).
2. EMP-07: tabbing through clearance silently voids a prepared settlement; empty saves ₹0.
3. EMP-04: the reversible Prepare step warns "Permanent"; the real lock looks harmless.
4. EMP-10: bulk salaries overwrite with no final confirm or old-vs-new view.
5. DAY-22: Approve can be pushed off-screen on phones (estimated, not measured).
6. DAY-28: approved future leave can't be cancelled from the app, though the server supports it.
7. DAY-24 / DAY-01 / EMP-02: wrong comment, wrong day count, wrong salary (fixed in PR #4).
8. PAY-01 / PAY-26: payroll finalize and statutory rates change with no one-way warning or diff.
9. C-01 / C-05: red and green text fail contrast in dark mode.
10. GAP-01 / EMP-06: one-click hard deletes; offboarding allows last day before resignation.

Evidence for each verdict is in the per-dimension plan (§5) and the register.

---

## 2. Discovery

**Stack:**
- React 19 with TanStack Start (SSR), TanStack Router file routes and TanStack Query.
- Tailwind CSS v4 configured in `src/styles.css`.
- shadcn "new-york" components on Radix.
- `lucide-react` icons, `sonner` toasts, `cmdk`.
- Vite 8 with Nitro (Vercel preset, `sin1`), Bun.
- Supabase backend.

The product is an HR, attendance and payroll app for Indian SMEs (PF, ESI, PT, TDS, IST, INR).

**Roles** come from `src/lib/nav.ts` (`NAV_ROUTES`): employee, team lead or manager, HR, admin and owner.

**Flows audited** (42 user-facing pages; coverage depth is in the matrix below):

| Area | Screens |
|---|---|
| Sign-in and app shell | `/auth` (sign-in, forgot), `/mfa`, `/set-password`, the auth gate and health banner, app shell (header, drawer, bottom bar, idle timeout), command palette, notifications, profile, 404 and error boundary |
| Daily work | `/home` (cockpit, punch clock, team), `/mark`, `/work-hours`, `/requests`, leave request sheet, `/approvals`, `/report`, `/holidays` |
| Employee lifecycle | `/employees`, bulk upload, bulk salaries, `/onboard`, `/onboarding-checklist`, offboarding (initiate, pipeline, clearance, settlement, impact), `/documents`, `/my-documents`, `/letters`, `/assets`, Alumni Vault |
| Payroll and money | `/payroll-runs` (finalize, publish), `/salary-rules`, `/tax-declaration`, `/my-payslips`, `/reimbursements`, `/hr-reports`, `/balances-import`, `/pilot-reconciliation` |
| Settings and admin | `/policies` (leave rules, balances, shift, exit), `/chains`, `/settings/organization`, `/locations`, `/codes`, `/access`, `/audit-log`, `/data-requests`, `/data-retention`, `/system-health`, `/go-live` |

**Coverage matrix.** ✓ = read and audited. ◐ = partial (skimmed, or judged from class names or grep).
N/A = doesn't apply, with the reason below.

| Flow | Lay | Type | Col | Depth | States | Motion | UX | Nav | Copy | Resp | A11y | Polish |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Sign-in, MFA, set-password | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| App shell, palette, notifications, errors | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Profile | ✓ | ✓ | ✓ | ✓ | ✓ | N/A¹ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Home, attendance, leave, approvals, my requests | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Work hours | ✓ | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ |
| Approval steps (chains), holidays, policy panels | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ |
| Report (route file only; grid in `features/reports` ◐) | ✓ | ✓ | N/A² | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ |
| People list, profile/edit, onboard, checklist | ✓ | ✓ | ✓ | ✓ | ✓ | N/A³ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Bulk upload, bulk salaries, offboarding | ✓ | ✓ | ✓ | ✓ | ✓ | N/A³ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Probation, teams, salary revision, bank changes, offboarding metrics | ◐ | N/A⁴ | N/A⁴ | N/A⁴ | ◐ | N/A⁴ | ◐ | N/A⁴ | ◐ | ◐ | ◐ | ◐ |
| Documents, letters, assets, Alumni Vault | ✓ | ✓ | ✓ | ◐ | ◐ | N/A³ | ◐ | ◐ | ✓ | ◐ | ✓ | ◐ |
| Payroll runs, payslips, reimbursements, balances import | ✓ | ✓ | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Tax declaration, salary rules | ✓ | ◐ | ◐ | ◐ | ✓ | N/A³ | ✓ | ✓ | ✓ | ◐ | ◐ | ✓ |
| HR reports, pilot reconciliation | ✓ | ◐ | ◐ | ◐ | ◐ | N/A³ | ◐ | ✓ | ◐ | ◐ | ◐ | ◐ |
| Settings and admin (11 screens) | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ |

¹ Static page with no motion. ² The route file has no colour logic. ³ No custom motion beyond the shared
dialog, which is covered globally. ⁴ Grep-level only; these files were not read in full (see §7).

**Figma:** none used or created. The connected account is a Starter plan with a View seat, which can't
edit files and has a small monthly cap on connector calls, so you chose the file-based fallback. There are
no existing Figma files or references in the repo. The v2 design system is delivered as importable
variables (`tokens/`) plus a visual page.

---

## 3. Findings register

Critical and High findings are below with full detail. All 190 are in
[`FINDINGS-REGISTER.md`](./FINDINGS-REGISTER.md).

**Re-check, 2026-12-09.** Every Critical and High finding was re-read against the code, tracing one level
further (helpers, server functions, shared components). Of the 28 code-based ones: 4 were wrong as
written (DAY-03, AUTH-16, PAY-19, DAY-21), 13 were partly right, and 11 held. High dropped from 30 to 11;
the rest moved to Medium or Low with corrected text in the register. Medium and Low rows were **not**
re-checked, so expect a similar error rate there.

| ID | Flow / screen | Dimension | Evidence | Issue | Impact on user | Sev | Recommended fix |
|---|---|---|---|---|---|---|---|
| EMP-01 | Offboarding: final settlement | States, UX | `features/offboarding/SettlementDialog.tsx:538`; `useOffboarding.ts:152,331-354` | Footer read the calculation before it loaded; old figures never cleared | Crash, or a settlement acted on for the wrong person | **Critical** | **Fixed in PR #4**: clear on open, disable until loaded, ignore stale replies |
| EMP-07 | Clearance | States, UX | `features/offboarding/ClearanceDialog.tsx:61-109`; `lib/fnf.functions.ts:640,682-704`; `useOffboarding.ts:171-174,281-304` | Every blur on a recovery amount saves even if unchanged, writes an audit row and resets `prepared_by_user_id`; empty saves ₹0; the status select shows a stale value (calculation never refetched); no labels | Tabbing through the form silently voids a prepared settlement; recoveries drop to zero | High | Save only on change with an explicit Save; validate empty; refetch after save; labels |
| EMP-04 | Settlement → Impact | UX, Copy, Colour | `SettlementDialog.tsx:532-545`; `ImpactDialog.tsx:31,34,102-106,133-164`; `lib/fnf.server.ts:1632-1659,1966-1972` | The Prepare step (status stays draft, nothing locks) shows "Permanent & Irreversible"; the same green button serves prepare and lock; "90-day" is hard-coded while `alumni_portal_days` is editable | Preparers fear the wrong step; the real lock looks harmless; wrong number shown | High | Stage-aware copy; destructive style on the lock; read the setting |
| EMP-10 | Bulk salaries | UX | `routes/_authenticated/employees_.bulk-salaries.tsx:75-97`; `BulkUploadFlow.tsx:224-229`; `lib/bulk-salaries.functions.ts:297-300,342-354` | A review step exists, but there is no final confirm and no old-vs-new view; the update overwrites and the audit keeps no old values | A wrong file changes many salaries with no easy way back | High | Final confirm with count and total change; old vs new columns; log old values |
| DAY-22 | Approvals (phone) | Responsive | `features/approvals/components/WaitingSection.tsx:289,343-410` | The action group doesn't wrap: LWP label plus three buttons need ~390px in a ~310px card (estimated from classes, not measured). The LWP checkbox shows on every card | Approve can be off-screen on phones | High | Let the actions wrap or stack; show LWP only when there's a shortfall |
| DAY-28 | My requests | UX | `routes/_authenticated/requests.tsx:425,581`; `lib/leave-approval.server.ts:578-641` | The server handles cancelling approved leave (`requestCancellation`), but Withdraw only renders for pending requests | Employees are stuck with approved leave they no longer need | High | Show "Request cancellation" on approved future leave |
| DAY-24 | Approvals | UX | `WaitingSection.tsx`; `approvals.tsx:60`; `useApprovalsActions.ts` | One shared comment; the "A" shortcut also sent it | Comment sent with the wrong request | High | **Fixed in PR #4** |
| DAY-01 | Leave request sheet | UX | `components/leave/LeaveRequestSheet.tsx:170-173,464` | Half day showed Requested 1d while the projection used 0.5 | Numbers don't add up | High | **Fixed in PR #4** |
| EMP-02 | Profile dialog | UX | `components/EmployeeProfileDialog.tsx`; `lib/employees.queries.ts:45-53` | Salary never reached the dialog: always "Not configured" / "New Regime" | HR sees wrong pay data | High | **Fixed in PR #4** (real salary; tax regime row removed) |
| EMP-03 | Profile dialog | UX | `EmployeeProfileDialog.tsx:336` | "Salary effective date" showed the join date | Misleading pay information | High | **Fixed in PR #4** (row removed) |
| C-01 | All screens (35 uses) | Colour, A11y | `text-destructive`, e.g. `CockpitHome.tsx:533,560`; `LeaveBalanceSummary.tsx:108` | Red text fails AA: 3.00–3.08 in dark mode, 4.06–4.41 on light red tints | Errors and warnings hard to read | High | Use `text-destructive-text` (6.0–7.3) |
| C-05 | Offboarding, holidays | Colour | `OffboardingPipeline.tsx:206`; `ImpactDialog.tsx:66`; `holidays.tsx:425` | Emerald text with no dark variant: 2.28–3.44 | Unreadable in dark mode | High | `success-text` token |

**Moved down by the re-check** (corrected text in the register):

| ID | Verdict | Now | What's actually true |
|---|---|---|---|
| DAY-03 | Wrong (twice) | Medium | Both screens share `punchAttendance`; clearing today already checked the person out. Real gap was the half-day choice and leave confirm on `/mark`. Fixed in PR #4 (Clear removed) |
| AUTH-16 | Wrong | Low | Sign-out clears only leave withdrawals still in their 5-second undo window, not attendance. Fixed in PR #4 |
| PAY-19 | Wrong | Low | Phone payslip cards do show gross, deductions and net. Only the marketing copy stands |
| DAY-21 | Mostly wrong | Low | Buttons are 44px on phones (`size="sm"` has `max-md:h-11`); 28px only on desktop |
| PAY-01 | Partly right | Medium | Finalize has a confirm with totals; true that there's no reopen and no one-way warning. Owner wants reopen: needs a migration |
| PAY-26 | Partly right | Medium | No confirm or diff for PF/ESI; errors are plain English, not raw |
| PAY-08 | Partly right | Medium | Optimistic update and error toast exist; no saving state, empty saves 0, unlabelled |
| DAY-32 | Partly right | Medium | No aria-pressed or linked errors; inputs are 44px on phones; the raw preset buttons are ~32px |
| EMP-06 | Mixed | Medium | No last-day ≥ resignation check anywhere (Medium); draft persists (Medium); label, cap and in-notice parts Low |
| EMP-05 · EMP-08 · GAP-01 · GAP-02 | Confirmed | Medium | Real, but limited impact: HR-only or recoverable |
| AUTH-01 · AUTH-08 · ADM-21 | Partly right / confirmed | Medium | See register |
| AUTH-25 · ADM-01 · EMP-09 | Partly right | Low | ADM-01: only unused codes can be deleted. EMP-09: errors are visible under each cell |

---

## 4. Design System v2

v2 is built from the existing brand. Every current token is **carried over** unchanged except one. Each
item is tagged NEW, CHANGED or CARRIED in the token files (`$extensions.com.checkindaily.status`) and on
the visual page.

| Group | v2 content | Status |
|---|---|---|
| Colour: surfaces and text | background, foreground, card, popover, secondary, muted, accent, and their foregrounds | Carried |
| Colour: brand | primary (navy `#003371` light / steel `#0088f2` dark), ring | Carried |
| Colour: destructive | destructive (solid buttons only), destructive-text (all red text) | Carried; usage rule is NEW |
| Colour: status | `success`, `warning`, `info` (base for tints, borders, dots) and `success-text`, `warning-text`, `info-text` | **NEW**. Replaces 437 raw palette uses |
| Colour: lines | border (carried), **input** (darkened to 3:1) | **CHANGED** |
| Type | Tailwind scale 12–24px with line heights; weights 400/500/600/700; Inter | Carried. **11px retired** |
| Spacing, radius | 4px grid; radius 2/4/6/8 | Carried |
| Elevation | 0 panels, 1 cards, 2 popovers, 3 dialogs | Carried, now named |
| Motion | 150/200/300ms, `transition-colors`, reduced-motion kill-switch | Carried, now named |
| Control heights | sm 32, md 36, lg 40, touch 44 | Carried values, **NEW** named tokens |
| Components | Button gets a **loading** state; Input gets an **error** state; **ToggleGroup/RadioGroup** for chips; **StatusChip** as the only chip; **AccessDenied**; one **ConfirmDialog** (typed-word variant for irreversible actions) | **NEW** or consolidated |

Contrast of the new and changed tokens, calculated:

| Theme | Token | Contrast |
|---|---|---|
| Light | `success-text` | 7.58 on card, 6.61 on its tint |
| Light | `warning-text` | 7.13 on card, 6.32 on its tint |
| Light | `info-text` | 7.52 on card, 6.51 on its tint |
| Light | `input` border | 3.17 on card, 3.03 on background |
| Dark | `success-text` / `warning-text` / `info-text` | 13.9–16.0 on surfaces, 12.2–12.8 on tints |
| Dark | `input` border | 3.08 on card, 3.32 on background |

The base status colours used as icons on a light card score 2.15–2.71, so the rule is that
meaning-carrying icons use the `*-text` tokens.

**Where it lives:**

- Code: proposed changes to `src/styles.css`, not made, as instructed.
- Figma-ready: `tokens/color.light.tokens.json`, `tokens/color.dark.tokens.json` (two modes of one
  "color" collection) and `tokens/primitives.tokens.json`, all in DTCG format. **Untested:** Figma's
  variables import (Local variables → Import, one colour file per mode) should accept DTCG, but this
  hasn't been tried. If it rejects the files, the Tokens Studio plugin also reads DTCG.
- Reference: `design-system.html`.

Token names match the Tailwind class stems and CSS variables (`success-text` → `--success-text` →
`text-success-text`), so a designer and a developer use the same word.

---

## 5. Enhancement plan

Effort: **S** is up to half a day, **M** is 1–3 days, **L** is a week or more. "AC" means acceptance
criteria, and every one can be checked.

### By dimension

| # | Dimension | Work item | Effort | Depends on | AC |
|---|---|---|---|---|---|
| 1 | UX | Fix EMP-01 (settlement null and stale data) — **done, PR #4** | S | — | Footer never reads a missing calculation; old figures cleared on open; a slow reply for an earlier employee is ignored (unit tests) |
| 2 | UX | Warn before sign-out drops a pending leave withdrawal (AUTH-16, corrected) — **done, PR #4** | S | — | Manual sign-out with a pending withdrawal shows a confirm; idle sign-out keeps it (unit tests) |
| 3 | UX | Comment per approval card (DAY-24); fix the half-day tile (DAY-01) — **done, PR #4** | S | — | Each card sends only its own comment; tiles sum correctly for a half day (unit tests) |
| 4 | UX | Attendance page parity with Home (DAY-03, corrected; owner decisions 2026-12-09) — **done, PR #4** | M | — | "Clear entry" removed and its server action deleted; marking today offers half day and the approved-leave confirm (unit tests) |
| 5 | UX | Confirm dialogs for every delete and irreversible action: codes, leave rules, exit checkpoints, probation, bulk salaries, statutory rates, finalize | M | Item 14 (ConfirmDialog) | Each listed action opens a confirm that names the object; irreversible ones say so; grep finds no unconfirmed `.mutate` on deletes |
| 6 | UX | Profile pay data (EMP-02/03) — **done, PR #4**; add "Request cancellation" for approved future leave (DAY-28) — open | M | — | The profile shows the real salary for HR; approved future leave can be cancelled from My Requests |
| 7 | Colour | Add v2 status and input tokens to `styles.css` | S | — | Tokens exist; `bun run test:a11y` passes in both themes |
| 8 | Colour | Replace `text-destructive` text with `text-destructive-text` (35 uses) | S | — | `rg -P "text-destructive(?!-)" src` returns 0 |
| 9 | Colour | Migrate 437 raw palette classes to status tokens, starting with `StatusChip` | M | 7 | `rg "(amber\|emerald\|sky\|rose)-[0-9]"` in `src/` returns 0 outside the documented exceptions |
| 10 | Typography | Retire `text-[11px]` → `text-xs` (289 uses) | M | — | `rg "text-\[11px\]"` returns 0; screenshots reviewed at 360px |
| 11 | Typography | One `formatInr` and one date helper; remove raw ISO dates | M | — | Money always has ₹ and en-IN grouping; `rg "\.slice\(0, ?10\)"` in UI returns 0; property test on `formatInr` |
| 12 | Components | Button `loading` prop; Input `aria-invalid` style; Badge `focus-visible` | S | — | Unit tests for the variants; used on the auth forms |
| 13 | Components | Consolidate chips (StatusChip only), loading, empty and error (`QueryState` only), Panel | M | 7 | `ShiftStatusBadge` and inline chip spans removed; one spinner implementation |
| 14 | Components | New `ConfirmDialog` (with typed-word variant), `AccessDenied`, `ToggleGroup`/`RadioGroup` | M | — | Used by items 5 and 16 and by DAY-07/14/32 |
| 15 | Components | Replace 31 native `<select>` with `Select`, and hand-rolled `<button>`/`<input>` with primitives | L | 12 | `rg "<select"` returns 0 in `src/features`; lint rule added |
| 16 | Accessibility | Inline, linked form errors (auth, leave, bulk grid, clearance, salary rules); label every input; fix fake tabs and grids (ADM-21, DAY-08, GAP-02) | L | 12, 14 | axe passes on every route, including open dialogs; keyboard walkthrough recorded |
| 17 | Accessibility | Extend `tests/a11y` to the untested routes (mfa, set-password, notifications, documents, letters, assets, tax, reimbursements, balances-import, pilot-reconciliation) and to open-dialog states | M | — | The spec lists every `NAV_ROUTES` path plus 5 dialogs; CI green |
| 18 | Responsive | Mobile layouts for approvals cards, payslip cards with figures, documents list, wide HR tables | M | 13 | 360px e2e screenshots with no horizontal scroll; payslip card shows net, gross and deductions |
| 19 | Navigation | Person deep links (`?employeeId=`); profile actions; merge the profile page and dialog; settings hub | M | — | Offboard from a row preselects the person; reload keeps the person and tab |
| 20 | Copy | One product name (CheckInDaily), one attendance verb, one LOP term, sentence case; remove jargon (database, runbook, RUM, cutover) and compliance claims (ADM-17, PAY-20) | M | — | Grep for the banned words returns 0; a copy deck agreed with you |
| 21 | Layout | Standard page widths (staff `max-w-3xl`, HR `max-w-6xl`, data-heavy `max-w-[1600px]`); group the payroll toolbar; match the skeleton to the shell | S | — | Widths documented in `FIGMA-RULES.md`; no layout shift on shell load |
| 22 | Motion | Remove `animate-pulse` as a status signal (ADM-21, DAY-30) | S | — | `rg animate-pulse` shows only skeletons |
| 23 | Polish | Fix false empty states (AUTH-20, GAP-12), duplicate text (DAY-11), plurals (EMP-22) | S | — | Each fixed screen has a loading-state test |
| 25 | UX | Clearance form (EMP-07): save only on change, with an explicit Save; reject empty; refetch after save; label inputs | S | — | Tabbing through the form writes nothing and keeps `prepared_by_user_id`; the select shows the saved value |
| 26 | UX | Stage-aware settlement copy and styling (EMP-04); read `alumni_portal_days` | S | — | Prepare says it can be changed; only the lock step says permanent and uses destructive styling |
| 27 | UX | Reopen a finalized payroll run until published (PAY-01; owner decision) | M | **A new migration** (0087's trigger blocks edits to finalized runs), applied by hand before the code ships | A finalized, unpublished run can be reopened to draft by HR; published runs stay locked; audited |
| 24 | Guardrails | Unit test that fails on raw palette classes, `text-[11px]` and `text-destructive` used as text (the repo already uses source-text tests) | S | 8–10 | The test is in `tests/unit` and runs in CI |

### Phased roadmap

| Phase | Focus | Items | Outcome |
|---|---|---|---|
| **0: this week** | Data safety | 1, 2, 3, 4, 6 (done in PR #4 except DAY-28); next: 25, 26, DAY-22, DAY-28, EMP-10 | No crash or wrong-person settlement; no misrouted comments; correct pay data; prepared settlements can't be silently voided |
| **1: weeks 1–2** | Quick wins | 7, 8, 12, 14, 5, 20, 22, 23 | Status tokens live; every destructive action confirmed; copy cleaned; contrast fails gone |
| **2: weeks 3–6** | Structural | 27, 9, 10, 11, 13, 16, 18, 19, 21 | Payroll reopen; tokens-only colour; one type scale; accessible forms; mobile-ready money and approval screens |
| **3: ongoing** | Hardening | 15, 17, 24, plus a Figma library | Lint and test guardrails stop regressions; full a11y coverage; Figma library published once a Full or Dev seat is available |

---

## 6. Open questions and assumptions

| # | Question / assumption | Critical? |
|---|---|---|
| 1 | ~~Should `/mark` allow marking *today*?~~ **Decided 2026-12-09:** keep both paths. They already share `punchAttendance`, so they were in sync all along (the audit's "double entries" claim was wrong). | Resolved |
| 1a | ~~Clear entry for today~~ **Decided 2026-12-09:** remove it (it did already check the person out; the audit's "clock keeps running" claim was wrong). The Attendance page also gets the half-day choice and the approved-leave confirm. Done in PR #4. Mistakes: ask an approver or HR (correction requests only cover past unmarked days). | Resolved |
| 2 | ~~Is payroll finalize reversible?~~ **Decided 2026-12-09:** reversible until published. Add "Reopen draft"; only Publish is permanent. | Resolved |
| 3 | ~~Who handles MFA recovery?~~ **Decided 2026-12-09:** the screen tells users to ask their HR admin, and users get one-time backup codes when they set up two-step sign-in. | Resolved |
| 4 | ~~Product name~~ **Decided 2026-12-09:** CheckInDaily everywhere. | Resolved |
| 5 | ~~Compliance claims (ADM-17, PAY-20)~~ **Decided 2026-12-09:** replace with factual wording ("Supports PF, ESI and PT calculations"; "Deductions follow your company's salary rules"). | Resolved |
| 6 | Target devices and browsers: assumed Android phones at 360px (matching the Pixel 5 Playwright project), plus Chrome and Edge desktop at 1366px and up. | Non-critical |
| 7 | Is the navy brand colour fixed? Assumed yes; v2 keeps it. | Non-critical |
| 8 | Statutory changes: assumed that salary-rule edits apply to runs created *after* the save (per the toast), not to drafts. | Non-critical |
| 9 | Several findings are marked "assumption" in the register (e.g. DAY-10/22 overflow at 320–360px). The re-check confirmed EMP-07's snap-back from code; DAY-22 rests on widths estimated from classes. Confirm layout claims in a browser before fixing. | Non-critical |

---

## 7. Limits: what was not checked

- **The app was not run.** All findings come from reading the source. Responsive overflow, hover and
  motion were inferred from class names.
- **Re-check of High findings (2026-12-09):** all 28 code-based Critical/High findings were re-read with
  one more level of tracing. 4 were wrong as written and 13 only partly right, so High fell from 30 to 11.
  **The 160+ Medium and Low rows were not re-checked**; treat them as leads, not facts, until verified.
- **Contrast** was calculated from the oklch tokens.
  - The 9 Tailwind values behind the v2 status tokens (emerald, amber and sky at 200, 500 and 800) were
    confirmed against the installed `node_modules/tailwindcss/theme.css`.
  - The other palette shades used in C-03 to C-06 (rose-600/700, emerald-600/700, amber-700, sky-600/700)
    came from memory and weren't confirmed against the package.
  - Hover, disabled-opacity and focus-offset colours were not checked.
  - Some tokens are slightly outside the sRGB range and were clamped: primary, destructive-text, ring.
- **Impact** was recorded as a separate field only for Critical and High findings.
- **Files only skimmed or not read:**
  - `ExitPolicyPanel.tsx` (about 40%), `DashboardGroups.tsx`, `TimelineDialog.tsx`
  - `src/features/reports/*`, `OffboardingMetrics`, `SalaryRevisionDialog`, `TeamsSection`,
    `BankDetailChangesPanel`, Letters `TemplateEditor`/`IssuedLettersList`
  - `useApprovalsKeyboard.ts`, `ScheduledJobsHealth.tsx`
- **Tests** were read, not run.
- **Figma:** nothing was created or read, at your choice. **Importing the DTCG token files into Figma
  has not been tested.**
- The v2 tokens are proposals. `src/styles.css` is unchanged. Code fixes live separately in PR #4
  (`fix/urgent-ux-safety`).
