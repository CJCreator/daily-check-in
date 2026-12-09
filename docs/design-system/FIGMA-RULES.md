# Design system rules: Figma → code

Rules for turning Figma designs (via the Figma MCP connector) into code in this repo. Facts below were
read from the code on 2026-12-09. Items marked **(v2, proposed)** come from
[`AUDIT.md`](./AUDIT.md) and do not exist in code yet. Don't use a v2 token until it lands in
`src/styles.css`.

## 0. The short version

1. Map every Figma colour to a **semantic token class** (`bg-card`, `text-muted-foreground`), never to
   a raw Tailwind palette class (`text-amber-800`) or a hex value.
2. Build from `src/components/ui/*` first (`Button`, `Input`, `Select`, `Dialog`, `Sheet`, `Tabs`,
   `Table`, `Checkbox`, `Switch`). Then use the app-level shared parts (`StatusChip`, `QueryState`,
   `ResponsiveList`, `DataTableFrame`, `EmptyState`). Write new markup only when neither fits.
3. Figma output from `get_design_context` is a **reference**, not code to paste. Rewrite it in this
   repo's classes, components and copy style.
4. Keep the house look: neutral surfaces, navy accent, 1px hairlines, 4px radius, Inter, tabular numbers,
   no gradients, no decorative shadows.
5. Every interactive control needs:
   - a visible `focus-visible` ring
   - a 44px touch target below `md`
   - an accessible name
   - every state: hover, focus, active, disabled with a reason, loading, error

## 1. Tokens

**Where:** `src/styles.css` is the single source.

- `@theme inline` (lines 41-80) maps Tailwind's `--color-*`, `--radius-*` and `--font-*` to CSS variables.
- `:root` (light, lines 82-121) and `.dark` (lines 123-158) hold the values as **oklch**.
- There is no token build step, Style Dictionary or JS theme object. Tailwind v4 reads the CSS directly
  through `@tailwindcss/vite`.

```css
@theme inline {
  --color-primary: var(--primary);
  --radius-md: 0.25rem;
}
:root  { --primary: oklch(0.33 0.12 255); }   /* navy  #003371 */
.dark  { --primary: oklch(0.62 0.19 250); }   /* steel #0088f2 */
```

### Colour tokens (current)

| Tailwind class stem | CSS var | Use |
|---|---|---|
| `background` / `foreground` | `--background` / `--foreground` | Page canvas and body text |
| `card`, `popover` (+ `-foreground`) | `--card`, `--popover` | Raised surfaces: panels, menus, dialogs |
| `primary` (+ `-foreground`) | `--primary` | The one main action per view, links, selected states |
| `secondary`, `accent`, `muted` (+ `-foreground`) | same | Quiet fills, hover rows, table headers |
| `muted-foreground` | `--muted-foreground` | Secondary text (6.2:1 light, 6.5:1 dark) |
| `destructive` (+ `-foreground`) | `--destructive` | **Solid** red buttons only |
| `destructive-text` | `--destructive-text` | **Red text**, including on red tints. Never use `text-destructive` for text: it fails in dark mode (3.1:1). |
| `border`, `input`, `ring` | same | Hairlines, input borders, focus ring |
| `sidebar-*` | same | App shell nav |

**(v2, proposed)** status tokens. These replace 437 raw amber, emerald, sky and rose classes:

| Token | Light | Dark | Use |
|---|---|---|---|
| `success` / `warning` / `info` | emerald-500 / amber-500 / sky-500 | same | Tints (`bg-success/10`), borders (`border-success/30`), dots |
| `success-text` / `warning-text` / `info-text` | emerald-800 / amber-800 / sky-800 | emerald-200 / amber-200 / sky-200 | Text and meaning-carrying icons on surface or tint (all ≥6.3:1) |
| `input` (changed) | `oklch(0.655 0.01 250)` | `oklch(0.50 0.02 260)` | Input borders that reach 3:1 (WCAG 1.4.11) |

Until v2 lands, copy the intent classes from `INTENT_STYLES` in `src/components/StatusChip.tsx:28-37`
rather than inventing new colour pairs.

### Other tokens

| Kind | Values | Rule |
|---|---|---|
| Font | `font-sans` = Inter variable, self-hosted (`public/fonts/*.woff2`); `font-mono` = system | Inter in Figma maps to `font-sans`. Never add a webfont link. |
| Type scale | Tailwind defaults: `text-xs` 12, `text-sm` 14, `text-base` 16, `text-lg` 18, `text-xl` 20, `text-2xl` 24 | Body text is `text-sm`; dense tables use `text-xs`. **Do not add `text-[11px]`** (289 legacy uses; v2 removes them). Map any Figma size under 12px to `text-xs`. |
| Weight | `font-medium` (labels), `font-semibold` (headings), `font-bold` (rare) | Map Figma "Semi Bold" to `font-semibold`. |
| Numbers | `.tabular-nums` (auto on `table`, number and date inputs) | Money and dates are always tabular and right-aligned in tables. |
| Radius | `rounded-sm` 2px, `rounded-md` 4px (default), `rounded-lg` 6px, `rounded-xl` 8px | Map Figma radius 4 to `rounded-md`. `rounded-full` only for avatars and dots. |
| Spacing | Tailwind 4px grid: `gap-2`, `px-3`, `py-2`, `space-y-1.5` are the house rhythm | Snap Figma spacing to the 4px grid. No arbitrary `p-[13px]`. |
| Elevation | `shadow-none` (panels), `shadow-xs` (cards, list cards), `shadow-sm` (popovers), `shadow-lg` (dialogs) | Depth comes from a border plus a surface colour, not from shadow. |
| Motion | `transition-colors` (default), `animate-in` / `animate-out` (`tw-animate-css`) on Radix `data-[state]` | Durations 150-200ms. A global `prefers-reduced-motion` rule kills motion (`styles.css:196`). Don't use `animate-pulse` to signal status. |
| Breakpoints | `sm` 640 (main), `md` 768 (table→card switch, touch sizing), `lg` 1024; `xl`/`2xl` unused | Design mobile-first at 360px (the Playwright `mobile` project is Pixel 5, 360×740). |
| Control height | `Button`/`Input`: `h-9` default, `sm` `h-8`, `lg` `h-10`, `icon` `h-11`; all `h-11` below `md` | Don't override to `h-7` or `h-6` on interactive controls. |

## 2. Component library

**Where:** `src/components/ui/` holds the primitives (shadcn "new-york" on Radix; see
`components.json`). Their siblings in `src/components/` are the shared app components. Feature
components live in `src/features/<area>/components/`. There is no Storybook. The components and
`tests/unit/*` are the documentation.

The architecture is a function component plus `cva` variants plus `cn()`. Radix parts are styled through
`data-[state=…]`, and `asChild` comes from Radix Slot.

```tsx
// src/components/ui/button.tsx (trimmed)
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium focus-visible:ring-2 disabled:opacity-50 [&_svg]:size-4",
  {
    variants: {
      variant: { default: "bg-primary text-primary-foreground hover:bg-primary/90", destructive: "...", outline: "...", secondary: "...", ghost: "...", link: "..." },
      size: { default: "h-9 px-4 py-2 max-md:h-11 max-md:min-h-[44px]", sm: "h-8 ...", lg: "h-10 ...", icon: "h-11 w-11" },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);
```

How to map a Figma component to code:

| Figma component | Code |
|---|---|
| Button (primary / secondary / ghost / destructive / link) | `Button` with that `variant`. "Approve" is `variant="default"`, never a hand-coloured emerald button. |
| Text field, textarea, select, checkbox, switch, tabs | `Input`, `Textarea`, `Select` (Radix, not native `<select>`), `Checkbox`, `Switch`, `Tabs` |
| Modal / confirmation | `Dialog`; use `AlertDialog` for destructive or irreversible actions. Irreversible money or data actions also need a typed-word confirm (pattern: `features/payroll/components/PublishDialog.tsx`). |
| Side panel / mobile drawer | `Sheet` |
| Status pill | `StatusChip` (intent: neutral, warning, info, success, danger, plus an icon). Not `Badge`, not `ShiftStatusBadge`, and not inline spans. |
| Card / panel | `Panel` (`ui/panel.tsx`) or `rounded-md border bg-card` |
| KPI strip | `StatRow` / `Stat` |
| Data table | `ui/table` inside `DataTableFrame` (HR/admin); `ResponsiveList` for staff screens (table at `md+`, cards below) |
| Loading / empty / error | Wrap the query in `QueryState`. Don't hand-roll spinners or "No data" text. |
| Toast | `toast` from `sonner`. Also call `announce()` from `LiveAnnouncer` for results, and show **inline** errors for forms. Toasts are a supplement only. |
| Selectable button group (slots, presets, codes) | A radio group or `aria-pressed` toggle buttons with a focus ring. Not plain `<button>`s that show their state by colour. |

Gaps to know about:

- `Button` has no `loading` prop. Use `disabled` plus a `Loader2` icon with `animate-spin`, and keep the label.
- `Input` has no `aria-invalid` style. Add `aria-invalid` and `aria-describedby` to the error text yourself.
- `Badge` uses `focus:` instead of `focus-visible:`.

## 3. Frameworks and build

- **UI:** React 19, TanStack Start (SSR) with TanStack Router (file routes) and TanStack Query.
- **Styling:** Tailwind CSS v4 (`@tailwindcss/vite`), `tw-animate-css`, `class-variance-authority`,
  `clsx` + `tailwind-merge` via `cn()` (`src/lib/utils.ts`).
- **Primitives:** Radix UI (dialog, alert-dialog, dropdown, popover, select, tabs, checkbox, switch,
  progress, label, slot) and `cmdk` for the command palette.
- **Build:** Vite 8. Plugins in `vite.config.ts`: tailwind, tanstackStart, nitro (preset `vercel`,
  region `sin1`, build only), react. Package manager and test runner: **Bun** (`bun run build`,
  `bun test`). Path alias: `@/*` → `src/*`.

## 4. Assets

- **Static** files go in `public/` and are referenced by absolute path (`/favicon.png`, `/og-image.png`,
  `/icons/icon-192.png`, `/fonts/inter-latin-var.woff2`). Head links are in `src/routes/__root.tsx`.
- **Bundled** images go in `src/assets/` and are imported as modules. The only one is
  `logo-mark-cropped.png`, used in `AppShell.tsx`, `auth.tsx` and `set-password.tsx`.
- **Caching:** `public/_headers` makes `/assets/*` and `/fonts/*` immutable for a year and everything
  else must-revalidate. There's no CDN beyond Vercel's, no image component and no webp pipeline. Use a
  plain `<img>` with `width`, `height` and `alt`.
- **From Figma:** export raster images as PNG at 1x and 2x and keep them small. Don't add images for
  decoration (the house style has none). Don't hot-link Figma asset URLs: they expire.

## 5. Icons

- Use `lucide-react` only, imported by name. Don't add another icon set or SVG sprite.
- Sizes: `size-4` (default; `Button` auto-sizes svg children), `size-3.5` in dense rows, `size-3` in
  chips. Use `size-*`, not `h-4 w-4`.
- Decorative icons get `aria-hidden="true"`. Icon-only buttons get an `aria-label`. An icon that is the
  only signal of a status must meet 3:1 contrast. Use `*-text` colours, not the `*-500` shades, which
  fail on light surfaces.
- Map a Figma icon to the closest lucide name (`AlertTriangle`, `CheckCircle2`, `Clock`, `ShieldCheck`,
  `FileText`).

```tsx
import { Clock } from "lucide-react";
<Clock className="size-4 text-muted-foreground" aria-hidden="true" />
```

## 6. Styling approach

- Utility classes in TSX only. No CSS Modules, no styled-components, no new CSS files.
- Global styles live only in `src/styles.css`: base border colour, tabular numbers, the
  `:focus-visible` 2px ring, inset focus in tables, and reduced motion.
- **Dark mode** is class-based. `.dark` goes on `<html>` via `@custom-variant dark`, and
  `ThemeToggle.tsx` cycles system, light and dark. A pre-paint script sits in `__root.tsx`. Tokens
  switch by themselves, so a `dark:` override is a smell. You should only need one for raw palette
  colours, which v2 removes.
- **Responsive:** mobile-first. Below `md`, controls are 44px (`max-md:h-11 max-md:min-h-[44px]`),
  tables become cards (`ResponsiveList`), and wide HR tables scroll inside `DataTableFrame`. The desktop
  nav appears at 1400px (`AppShell.tsx`). The shell max width is `max-w-3xl` for staff and
  `max-w-[1600px]` for HR.

## 7. Project structure

```
src/
  routes/                 file routes; __root.tsx is the only layout; _authenticated/* = signed-in pages
  components/ui/          primitives (shadcn/Radix + a few app-specific: panel, stat-row, responsive-list…)
  components/             shared app parts (AppShell, StatusChip, QueryState, CommandPalette…)
  features/<area>/        feature UI: components/, hooks/, helpers.ts, types.ts, *.functions.ts
  lib/                    logic: x.ts, x.server.ts, x.functions.ts, x.queries.ts; nav.ts = NAV_ROUTES
  styles.css              all tokens and global CSS
```

- To add a screen, create `src/routes/_authenticated/<name>.tsx` and add an entry to `NAV_ROUTES`
  (`src/lib/nav.ts:106`). That one registry drives the header, drawer, command palette and route guard.
  Don't edit `routeTree.gen.ts`.
- Put feature components in `src/features/<area>/components/`. Promote a component to
  `src/components/` only when a second area needs it.

## 8. Copy rules (apply to any text taken from Figma)

- Sentence case everywhere, including buttons, dialog titles and headings.
- Plain words for HR users. No database, migration or route jargon ("PostgreSQL", "runbook", "probe",
  "update 0137", `/payroll-runs`).
- One product name, **CheckInDaily**, in `<title>` and the UI. One verb for attendance (**Start day /
  End day**). One term for unpaid leave (**Loss of Pay (LOP)**).
- Dates: use the helpers in `src/lib/format.ts` (`formatDateIst`) and never show raw ISO. Money: one INR
  helper with `₹` and en-IN lakh grouping (v2 consolidates `formatMoney`, `formatRupees` and
  `formatNumberIn`).
- Never claim legal compliance in UI copy ("complies with PF/ESI rules"). Say what the feature does.
- Error messages say what happened and what to do next, inline next to the field, and never repeat the
  raw server message. Convert errors with `toUserMessage` (`src/lib/user-message.ts`), and use
  `toastError` (`src/lib/friendly-error.ts`) for the supplementary toast.
- Text on a user-picked colour (attendance codes) uses `contrastText()` (`src/lib/attendance.ts`).
  Never hard-code `#fff`.

## 9. Figma MCP workflow for this repo

1. Get the node URL. Call `get_design_context` (load the `/figma-design-to-code` skill first), then
   `get_screenshot` for visual reference.
2. Map Figma variables to the token table in §1. If the design uses a colour with no token, stop and
   flag it. Don't add a raw class.
3. Find the existing component (§2) before writing markup. Use `search_design_system` and Code Connect
   when the Figma library has them.
4. Build at 360px first, then `md` and `lg`. Check dark mode.
5. Verify: `bun run typecheck`, `bun run lint`, `bun run test:unit`, and `bun run test:a11y` for touched
   screens. Many unit tests assert on source text, so search `tests/` for a file name before moving or
   renaming it.
