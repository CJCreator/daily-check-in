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
including one critical settlement bug. 190 findings: 1 critical, 30 high, 89 medium, 70 low.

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

1. EMP-01: settlement dialog crashes or shows the previous employee's figures.
2. DAY-03: clearing today's attendance leaves the work clock running.
3. AUTH-16: sign-out deletes unsynced attendance.
4. DAY-24: one comment box shared across approvals.
5. PAY-01 / EMP-04: irreversible payroll steps are unclear or mislabelled.
6. PAY-26 / EMP-10: statutory rates and bulk salaries save without confirmation.
7. ADM-01 / GAP-01: one-click deletes of codes, leave rules and checkpoints.
8. AUTH-01 / DAY-32 / EMP-09: toast-only errors and unlabelled inputs.
9. C-01 / C-05: red and green text fail contrast in dark mode.
10. PAY-19 / DAY-22: payslips and approvals break on phones.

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

| ID | Flow / screen | Dimension | Evidence | Issue | Impact on user | Sev | Recommended fix |
|---|---|---|---|---|---|---|---|
| EMP-01 | Offboarding: final settlement | States, UX | `features/offboarding/SettlementDialog.tsx:538` reads `activeCalculation.prepared_by_user_id` outside the loading guard at `:76`; `useOffboarding.ts:152` (null start), `:331-354` (modal opens before data, old data never cleared) | First open renders with null and crashes. Later opens show the previous employee's figures with live buttons | Crash on the most irreversible step, or a settlement prepared or confirmed for the wrong person | **Critical** (verified by code reading) | Null-guard the footer, clear the old calculation on open, disable the footer while loading, add an e2e test |
| AUTH-01 | Sign-in, MFA, set-password | UX, A11y | `routes/auth.tsx:80,100`; `set-password.tsx:181,198`; `mfa.tsx:141` | Errors are toast-only with raw Supabase text; no `aria-invalid` or linked error | Users miss errors, and screen-reader users get weak feedback (3.3.1, 3.3.3) | High | Inline `role="alert"` error, plain-language mapping |
| AUTH-08 | MFA | UX, Nav, Copy | `routes/mfa.tsx:282-284` | "Lost authenticator" points to an "admin recovery runbook" | A locked-out user, or the only admin, has no way back | High | Name a contact; consider recovery codes |
| AUTH-16 | App shell: sign out | UX | `components/AppShell.tsx:249-256,499-506` | Sign-out clears the offline pending-attendance queue without warning | Lost attendance records, which turn into pay disputes | High | Warn and block when unsynced records exist |
| AUTH-25 | Command palette | Nav, UX | `components/CommandPalette.tsx:131-143,172-175` | Recent actions with no path do nothing | Dead clicks in the main shortcut tool | High | Store and replay the action, or hide it |
| ADM-01 | Codes | UX | `routes/_authenticated/codes.tsx:296` | Deleting an attendance code is one click with no confirmation | A mis-click destroys configuration | High | Confirm dialog naming the code |
| ADM-21 | System health | A11y | `routes/_authenticated/system-health.tsx:139-180` | Hand-built tabs with no tab roles or arrow keys; a pulsing red dot is the only fault signal | Screen-reader and keyboard users miss state and faults | High | Shared `Tabs` plus a text label |
| DAY-01 | Leave request sheet | UX | `components/leave/LeaveRequestSheet.tsx:170-173` vs `:464` | For a half day, "Requested" shows 1d while the projection uses 0.5 | The numbers don't add up, so employees lose trust | High | Show the effective requested days |
| DAY-03 | Attendance /mark vs Home | UX, data | `routes/_authenticated/mark.tsx:130,171-189`; `lib/approvals.functions.ts:2135` (`punchAttendance`), `:2339` (`clearAttendanceEntry`); `components/home/CockpitHome.tsx:719` | Both screens already use the same punch action, so marking syncs (corrected after re-check). But "Clear entry" on `/mark` deletes today's entry and leaves the work clock running. `/mark` also can't choose a half day and skips the leave-clash confirm | An orphaned running clock with no attendance; Home offers "Start day" again; wrong hours and pay inputs | High | Clearing today also handles the open session; add the half-day choice and the leave-clash confirm to `/mark` |
| DAY-21 | Approvals | A11y, UX | `features/approvals/components/WaitingSection.tsx:123,136,189` | Approve buttons are 28px; "Approve All" is louder than per-item actions | Mis-taps on phones; whole queue approved by accident | High | 44px targets; make Approve All secondary |
| DAY-22 | Approvals (mobile) | Responsive | `WaitingSection.tsx:343-406` | Checkbox and three actions in one row | Overflow on phones (assumption) | High | Stack the actions in a footer |
| DAY-24 | Approvals | UX | `WaitingSection.tsx:437-443`; `routes/_authenticated/approvals.tsx:60` (verified) | One comment state is shared across all cards, with a placeholder-only label | A comment is sent with the wrong request | High | Comment per request, with a real label |
| DAY-28 | My requests | UX | `routes/_authenticated/requests.tsx:425-434,581-592` | No way to cancel approved future leave | Dead end; HR has to step in | High | "Request cancellation" action |
| DAY-32 | Leave request sheet | A11y | `LeaveRequestSheet.tsx:262-436,517-521` | Toggle groups have no pressed state or focus ring; inputs are `h-8`; errors are not announced | Keyboard and screen-reader users can't complete the form reliably | High | ToggleGroup or radios, 44px inputs, linked errors |
| PAY-01 | Payroll: finalize | UX | `features/payroll/components/FinalizeDialog.tsx:90-103`; `RunToolbar.tsx:68-98` | One click; no reopen; not stated as one-way | Wrong payroll locked with no warning | High | State reversibility; add Reopen or a stronger confirm |
| PAY-08 | Payroll: deductions | A11y, States | `features/payroll/components/PayslipTable.tsx:331-345,560-575` | Unlabelled number inputs save money on blur, silently | Silent money edits; screen readers can't tell which employee | High | `aria-label`, saving/saved state, shared `Input` |
| PAY-19 | My payslips (phone) | Responsive | `routes/_authenticated/my-payslips.tsx:~236-245` | Mobile cards show no net, gross or deductions | Employees must open a PDF to see their pay | High | Show the figures on each card |
| PAY-26 | Salary rules | UX | `routes/_authenticated/salary-rules.tsx:~118-126,189,299` | PF, ESI and other statutory changes save with no confirm or diff; raw error toasts | A wrong rate flows into the next payroll | High | Confirm with a before/after summary |
| EMP-02 | Profile dialog | UX | `components/EmployeeProfileDialog.tsx:325-346` vs `lib/employees.queries.ts:45-53` (verified) | Salary and tax regime are never fetched, so it always shows "Not configured" / "New Regime" | HR sees wrong pay and tax data | High | Fetch through the HR-only function, or remove the block |
| EMP-03 | Profile dialog | UX | `EmployeeProfileDialog.tsx:336` | "Salary effective date" shows the join date | Misleading pay information | High | Show the real date, or drop it |
| EMP-04 | Settlement → Impact | UX, Copy, Colour | `SettlementDialog.tsx:540`; `ImpactDialog.tsx:31,105,133,161,163` | The "Prepare" step says "Permanent & Irreversible"; the real lock is green; "90-day" is hard-coded | Preparers fear the wrong step; the real lock looks harmless | High | Copy that depends on the stage; destructive styling; read the setting |
| EMP-05 | People list → offboard | Nav | `features/employees/EmployeesTable.tsx:586` | "Offboard…" loses the selected person | Re-search in a 50-item picker (3.3.7) | High | Pass `?employeeId=` and preselect |
| EMP-06 | Initiate offboarding | UX, A11y | `InitiateOffboardingDialog.tsx:44,91,106,179`; `useOffboarding.ts:105-112` | Broken label; silent 50-person cap; people already in notice can be picked again; no date check | Duplicate or wrong exits | High | Fix the label, show the count, filter, validate dates |
| EMP-07 | Clearance | States, A11y | `ClearanceDialog.tsx:61-108` | Select may snap back (assumption); saves on every blur; empty saves ₹0; no labels | Recoveries change silently | High | Explicit save, optimistic update, labels |
| EMP-08 | Bulk upload | States, UX | `components/BulkUploadFlow.tsx:126-146,303-312` | Failed rows stay "Ready"; reasons only in toasts | Partial failures can't be recovered | High | Mark the row "Failed" inline, plus a summary banner |
| EMP-09 | Bulk upload grid | A11y | `BulkUploadFlow.tsx:277-298` | Cell inputs unlabelled; errors only in `title` | Unusable with a screen reader (1.3.1, 4.1.2) | High | `aria-label`, `aria-invalid`, `aria-describedby` |
| EMP-10 | Bulk salaries | UX | `routes/_authenticated/employees_.bulk-salaries.tsx:82-97` | Commit with no preview of what changes | Mass payroll errors | High | Confirm with count and total change; old vs new columns |
| GAP-01 | Leave rules, exit policy | UX | `components/policies/LeaveRulesPanel.tsx:209-217`; `ExitPolicyPanel.tsx:429-437` | One-click delete | Leave balances and payroll inputs lost | High | Confirm (reuse the `chains.tsx:468` pattern) |
| GAP-02 | Work hours | A11y | `features/work-hours/DashboardGroups.tsx:54-57,215-217` | Clickable `div` group headers | Keyboard users can't expand groups (2.1.1) | High | `<button aria-expanded>` |
| C-01 | All screens (35 uses) | Colour, A11y | `text-destructive`, e.g. `CockpitHome.tsx:533,560`; `LeaveBalanceSummary.tsx:108` | Red text fails AA: 3.00–3.08 in dark mode, 4.06–4.41 on light red tints | Errors and warnings hard to read | High | Use `text-destructive-text` (6.0–7.3) |
| C-05 | Offboarding, holidays | Colour | `OffboardingPipeline.tsx:206`; `ImpactDialog.tsx:66`; `holidays.tsx:425` | Emerald text with no dark variant: 2.28–3.44 | Unreadable in dark mode | High | `success-text` token |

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
| 1 | UX | Fix EMP-01 (settlement null and stale data) | S | — | An e2e test opens Compute F&F first and twice in a row with no crash and the correct employee's name and figures |
| 2 | UX | Warn on sign-out with unsynced records (AUTH-16) | S | — | Unit test: with pending records, sign-out shows a confirm and keeps the queue |
| 3 | UX | Comment per approval card (DAY-24); fix the half-day tile (DAY-01) | S | — | A test types on card A and approves card B with an empty comment; tiles sum correctly for a half day |
| 4 | UX | Keep both attendance-marking paths in sync (DAY-03; decided 2026-12-09). They already share `punchAttendance`; remove "Clear entry" for today on `/mark`, and add the half-day choice and leave-clash confirm there | M | — | `/mark` offers no Clear for today (UI and server both refuse); the `/mark` dialog offers half day and the leave-clash confirm; a test covers mark → Home with no "Start day" re-offer |
| 5 | UX | Confirm dialogs for every delete and irreversible action: codes, leave rules, exit checkpoints, probation, bulk salaries, statutory rates, finalize | M | Item 14 (ConfirmDialog) | Each listed action opens a confirm that names the object; irreversible ones say so; grep finds no unconfirmed `.mutate` on deletes |
| 6 | UX | Fix profile pay data (EMP-02/03); add "Request cancellation" (DAY-28) | M | — | The profile shows the real salary for HR (audited read); approved future leave can be cancelled |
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
| 24 | Guardrails | Unit test that fails on raw palette classes, `text-[11px]` and `text-destructive` used as text (the repo already uses source-text tests) | S | 8–10 | The test is in `tests/unit` and runs in CI |

### Phased roadmap

| Phase | Focus | Items | Outcome |
|---|---|---|---|
| **0: this week** | Data safety | 1, 2, 3, 6 | No crash or wrong-person settlement; no lost attendance; no misrouted comments; correct pay data in the profile |
| **1: weeks 1–2** | Quick wins | 7, 8, 12, 14, 5, 20, 22, 23 | Status tokens live; every destructive action confirmed; copy cleaned; contrast fails gone |
| **2: weeks 3–6** | Structural | 4, 9, 10, 11, 13, 16, 18, 19, 21 | Synced attendance paths; tokens-only colour; one type scale; accessible forms; mobile-ready money and approval screens |
| **3: ongoing** | Hardening | 15, 17, 24, plus a Figma library | Lint and test guardrails stop regressions; full a11y coverage; Figma library published once a Full or Dev seat is available |

---

## 6. Open questions and assumptions

| # | Question / assumption | Critical? |
|---|---|---|
| 1 | ~~Should `/mark` allow marking *today*?~~ **Decided 2026-12-09:** keep both paths (the Home clock and the `/mark` dialog), kept in sync. How the sync behaves is still open; see 1a. | Resolved |
| 1a | ~~Sync behaviour~~ **Decided 2026-12-09:** the two paths already share `punchAttendance`. Remove "Clear entry" for *today* on `/mark`; mistakes go through a correction request. Assumed (reversible): the `/mark` dialog also gets the half-day choice and the leave-clash confirm. | Resolved |
| 2 | ~~Is payroll finalize reversible?~~ **Decided 2026-12-09:** reversible until published. Add "Reopen draft"; only Publish is permanent. | Resolved |
| 3 | ~~Who handles MFA recovery?~~ **Decided 2026-12-09:** the screen tells users to ask their HR admin, and users get one-time backup codes when they set up two-step sign-in. | Resolved |
| 4 | ~~Product name~~ **Decided 2026-12-09:** CheckInDaily everywhere. | Resolved |
| 5 | ~~Compliance claims (ADM-17, PAY-20)~~ **Decided 2026-12-09:** replace with factual wording ("Supports PF, ESI and PT calculations"; "Deductions follow your company's salary rules"). | Resolved |
| 6 | Target devices and browsers: assumed Android phones at 360px (matching the Pixel 5 Playwright project), plus Chrome and Edge desktop at 1366px and up. | Non-critical |
| 7 | Is the navy brand colour fixed? Assumed yes; v2 keeps it. | Non-critical |
| 8 | Statutory changes: assumed that salary-rule edits apply to runs created *after* the save (per the toast), not to drafts. | Non-critical |
| 9 | Several findings are marked "assumption" in the register (e.g. DAY-10/22 overflow at 320–360px, EMP-07 snap-back). Confirm them in a browser before fixing. | Non-critical |

---

## 7. Limits: what was not checked

- **The app was not run.** All findings come from reading the source. Responsive overflow, hover and
  motion were inferred from class names. EMP-01, EMP-02 and DAY-24 were re-checked line by line, but
  were not reproduced in a browser.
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
- The v2 tokens are proposals. `src/styles.css` and all other code are unchanged.
