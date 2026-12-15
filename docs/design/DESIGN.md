# CheckInDaily design system

Status: **draft, step 1 of the UI/UX plan** (`.scratch/ui-ux-plan-2026-12-15/PLAN.md`).
This file describes the system the app already uses, plus the additions in `src/styles.css`.
It is the reference for every screen change. When this file and a screen disagree, fix the screen.

## 1. Principles

1. **Evolve, don't replace.** Keep the navy, calm, institutional look from `src/styles.css`. No rebrand (ADR 0030).
2. **Every state is visible.** Loading, empty, error and success come from shared components, not ad-hoc text.
3. **One pattern per job.** Same status words, same confirmation tiers, same table frame everywhere.
4. **Owner terms.** Loss of Pay (LOP), Check in and Check out, Former employee, People. Role names come from display aliases; never hard-code "Manager" or "HR".

## 2. Colour

Semantic tokens only. Never use raw Tailwind palette colours (`text-red-600`, `bg-slate-100`, hex in JSX).

| Token | Use |
|---|---|
| `background`, `card`, `popover` | Canvas, panels, menus |
| `foreground`, `muted-foreground` | Primary and secondary text |
| `border`, `input` | Hairlines; form control borders (3:1 non-text contrast) |
| `primary`, `ring` | Navy accent, focus ring |
| `success`, `warning`, `info`, `destructive` | Solid colour for dots, icons, bars |
| `success-text`, `warning-text`, `info-text`, `destructive-text` | Text on a tint (`/10`) or on the background |

Rule: text on a tint uses the `-text` token. Tints are the solid token at `/10` with a `/30` border.

## 3. Type scale

Body text is 14px. Nothing below 12px. Tabular numbers for money, dates and codes.

| Class | Size / line height | Weight | Use |
|---|---|---|---|
| `text-page-title` | 20px / 28px | 600 | Page `h1` (today the shell uses `text-base`; migrating in step 2) |
| `text-section` | 16px / 24px | 600 | Section headings inside a page |
| `text-sm` | 14px / 20px | 400–500 | Default body, form fields, table cells, buttons |
| `text-meta` | 12px / 16px | 500 | Labels, table headers, badges, timestamps only |

Retire `text-[10px]` and `text-[11px]`. Plain `text-xs` (12px) is allowed only for `text-meta` uses.

Known debt: `text-xs` and 10–11px utilities appear about 1,072 times across 165 files. They are replaced slice by slice, not in one pass.

## 4. Spacing, shape, elevation

- Spacing: 4px base. Page padding 16px on phones, 24px on desktop. Section gap 24px. Panel padding 16px.
- Table rows: 40px default; 32px dense only in payroll and reports.
- Radius: `md` (4px) for controls, `lg` (6px) for panels. The scale in `styles.css` is kept.
- Elevation: a 1px border for panels. Shadows only on popovers, sheets and dialogs.
- Touch targets: 44px minimum on small screens (`Button` already does this).

## 5. Layout

- **Shell:** header (brand, main links, one search control, one account area), mobile bottom bar (four tabs plus a launcher), menu drawer. Source: `src/components/AppShell.tsx`, `src/lib/nav.ts`.
- **Page:** title row (title and at most one primary action), optional stat strip, then content in one panel or one table frame.
- **Width:** `wide` for tables and dashboards, `narrow` for forms. Set per screen in `src/lib/nav.ts` only.

## 6. Components

Use these; do not build a new container or table.

| Need | Use | Notes |
|---|---|---|
| Any container or section | `ui/panel.tsx` (`Panel`) | The only container. Today used in one file; target every screen |
| Any wide table | `ui/data-table-frame.tsx` (`DataTableFrame`) | Scrolls inside the frame, never the page |
| Table | `ui/table.tsx` | Not raw `<table>` |
| Checkbox | `ui/checkbox.tsx` | Must have an accessible name |
| Loading | `ui/loading-state.tsx` (`LoadingState`) | Not literal "Loading..." text |
| Empty list | `ui/empty-state.tsx` (`EmptyState`) | Say what is missing and what to do next |
| Query wrapper | `QueryState`, `QueryErrorState`, `QueryEmptyState` | Wrap every screen's data |
| Status words | `StatusChip` | One vocabulary per state |
| Summary numbers | `ui/stat-row.tsx` (`StatRow`) | |
| Mobile list of records | `ui/responsive-list.tsx` (`ResponsiveList`) | Cards on phones |
| Confirmation | `ConfirmDialog` plus the tiers in section 7 | Not ad-hoc alert dialogs |
| Leave request | `leave/LeaveRequestSheet.tsx` via `useLeaveSheet()` | The only leave sheet |

## 7. Interaction rules

### 7.1 Three confirmation tiers

| Tier | When | Pattern |
|---|---|---|
| Reversible | Approve, mark, edit a draft | Act at once. Undo toast for 5 seconds. |
| Consequential | Finalise a payroll run, withdraw approved leave | Inline confirmation in the same place |
| Irreversible | Publish payroll, offboarding, F&F settlement, retention purge | Typed or hard confirmation. Never undoable. |

### 7.2 Feedback

- Every async action shows pending, success and failure the same way: a toast plus, where it helps, an inline message.
- Errors name the fix in plain words. Never show raw database text (CONVENTIONS.md).
- Results announce through `LiveAnnouncer`.

### 7.3 Keyboard and focus

- Every action reachable by keyboard. Visible focus everywhere (global `:focus-visible` in `styles.css`).
- Sheets and dialogs trap focus and return it on close.

### 7.4 Motion

- State changes: 150ms ease-out. No motion on data refresh.
- Reduced motion is respected globally (`styles.css`).

## 8. Responsive rules

- Test widths: 360px (phone), 768px (tablet), 1280px (laptop).
- Wide tables scroll inside their frame. Under 768px, use `ResponsiveList` where a clear primary column exists.
- No horizontal page scroll at any tested width.
- Header links from 1280px today. The ADR says 1024px; decision pending (plan question Q4).

## 9. Accessibility (WCAG 2.2 AA)

- Text contrast 4.5:1; large text and UI 3:1.
- Attendance-code colours are HR-chosen data. They must pass 4.5:1 against both themes at save time (planned).
- Every field has a visible label. Errors link to the field and are announced.
- Focus is never hidden. Tables have headers. Checkboxes and selects have names.
- Checked by axe in the Playwright suite (`tests/a11y`). Zero serious or critical issues per screen is the bar.

## 10. Copy

- Plain words. Short sentences. Name the thing and the next step.
- Owner terms only: **Loss of Pay (LOP)**, **Check in / Check out**, **Former employee**, **People**.
- Compliance text is factual: "Supports PF, ESI and PT calculations". No legal claims.
- Dates `formatDateIst`; money `formatRupees` (`src/lib/format.ts`).

## 11. How to check a change

1. `bun run typecheck` and `bun run typecheck:tests`.
2. `bunx eslint src tests scripts` (scoped; full `eslint .` hangs).
3. `bun run test:unit`.
4. `bun run build`.
5. Accessibility: `bun run test:a11y` needs a working backend or mock. Until that baseline exists, accessibility is unverified.
6. Screens: check at 360, 768 and 1280px in light and dark.

## 12. Known gaps

- No valid accessibility baseline yet (the local Supabase stack needs Docker, which is not installed).
- `CONTEXT.md`, `docs/AUDIT-LEDGER.md` and `.scratch/ux-performance-overhaul/spec.md` are referenced by ADR 0030 but do not exist. This file replaces `CONTEXT.md` as the visual reference.
- Panel, EmptyState, LoadingState and DataTableFrame are under-used; migration is plan steps 3 and 5.
