# CheckInDaily design system

Reference for every screen. When a screen disagrees with this document, fix the screen. Tokens live in `src/styles.css`; shared components live in `src/components/ui`.

## 1. Principles

1. **The day is the product.** Most visits answer one question: what is my day, and what do I do next? Home answers it with one number, one line, and one button.
2. **Calm by default.** Neutral surfaces and one navy accent. Status colors appear only when they carry meaning.
3. **Every state is designed.** Loading, empty, error, and success use shared components with matching heights to avoid layout shift.
4. **One pattern per job.** One menu, one panel look, one status vocabulary, and three confirmation tiers.
5. **Users' words.** Use Loss of Pay (LOP), Check in and Check out, Former employee, and People. Read role names from display aliases; never hard-code them.

## 2. Color

Use semantic OKLCH tokens only. Avoid raw palette classes and hex values in JSX. Aim for roughly 60% canvas, 30% panels, and 10% accent.

| Token                                       | Use                                              |
| ------------------------------------------- | ------------------------------------------------ |
| `background`, `sidebar`, `card`, `popover`  | Canvas, menu, panels, floating layers            |
| `foreground`, `muted-foreground`            | Primary and secondary text                       |
| `border`, `input`                           | Decorative hairline, control border (3:1)        |
| `primary`, `ring`                           | Navy accent, focus ring                          |
| `success`, `warning`, `info`, `destructive` | Solid color for dots, icons, and bars            |
| `*-text`                                    | The same meaning as text on a tint or the canvas |
| `scrim`                                     | Backdrop behind dialogs and drawers              |

- A tint uses the solid token at `/10` with a `/30` border; its text uses the `-text` token.
- Never convey status with color alone. `StatusChip` pairs an icon with a label; breaks on the day line are striped.
- Dark mode raises surfaces by lightness: sidebar, canvas, card, and popover each step lighter.
- `tests/unit/token-contrast.test.ts` computes WCAG contrast from the tokens in both themes.

## 3. Type

| Class             | Size / line | Weight     | Use                                |
| ----------------- | ----------- | ---------- | ---------------------------------- |
| `text-page-title` | 24 / 32     | 650        | Page `h1`                          |
| `text-section`    | 16 / 24     | 600        | Section headings                   |
| `text-sm`         | 14 / 20     | 400 to 500 | Body, fields, table cells, buttons |
| `text-xs`         | 13 / 18     | 400 to 500 | Supporting text                    |
| `text-meta`       | 12 / 16     | 500        | Badges and timestamps              |

Do not use sizes below 12px. Apply `tabular-nums` to money, time, dates, and codes. Balance headings and prevent single-word trailing lines in paragraphs.

## 4. Space, shape, and depth

- Use an 8px grid with 4px half steps. Page padding is 16px on phones and 32px from 768px. Section gap is 24px. Panel padding is 20 to 24px.
- Radii are concentric: `sm` (4px) inside `md` (8px) inside `lg` (12px). Use `xl` (16px) for dialogs.
- `surface` (border, `lg` radius, card, `shadow-xs`) is the only panel look. Outside `src/components/ui`, `tests/unit/wp9-remediation.test.ts` scans `src/components` and `src/routes` and fails on `rounded-lg`, `rounded-xl`, `rounded-2xl`, `shadow-md`, `shadow-lg`, `shadow-xl`, and `bg-gradient` unless the line includes `// allowed exception`.
- Four elevations: `xs` (resting), `sm` (raised), `md` (popover), and `lg` (dialog).
- Named z-index layers: `layer-header` (30), `layer-tabbar` (40), `layer-overlay` (50), and `layer-skip-link` (60).

## 5. Layout and navigation

- **From 1280px:** fixed sidebar and slim top bar (search, shift status, notifications, and account).
- **Below 1280px:** the same `AppNav` menu inside a drawer.
- **Phones:** a bottom tab bar in the thumb zone, clear of the safe area.
- Daily pages sit at the top of the menu; admin hubs collapse below. Items come from `src/lib/nav.ts` and follow the user's permissions.
- A page starts with a title row containing at most one primary action, followed by content. The hub name sits above the title.
- Width modes (`wide` for tables and dashboards, `narrow` for forms) are set in `src/lib/nav.ts`.
- `Ctrl K` or `Cmd K` opens the command palette. Approvals add `J`, `K`, `A`, and `R`.

## 6. Components

| Need                 | Component                                               |
| -------------------- | ------------------------------------------------------- |
| Section or container | `surface` utility, `Panel`                              |
| Wide table           | `DataTableFrame` with `ui/table` (scrolls inside frame) |
| Records on a phone   | `ResponsiveList`                                        |
| Any query            | `QueryState` (loading, error with retry, empty)         |
| Empty state          | `EmptyState` (what is missing, then what to do)         |
| Status words         | `StatusChip`                                            |
| Summary numbers      | `StatRow`                                               |
| Choice of 2 to 4     | `ToggleGroup`, `Tabs`                                   |
| Confirmation         | `ConfirmDialog` (see section 7.1)                       |
| Leave request        | `LeaveRequestSheet` via `useLeaveSheet()`               |
| Working day timeline | `DayLine` (pure math in `src/lib/day-line.ts`)          |
| Menu                 | `AppNav`                                                |

Every control supports these states: rest, hover, focus-visible, pressed (`scale 0.98`), disabled, busy, and invalid. Touch targets are at least 44px on phones.

## 7. Interaction

### 7.1 Three confirmation tiers

| Tier          | When                                              | Pattern                                    |
| ------------- | ------------------------------------------------- | ------------------------------------------ |
| Reversible    | Approve, mark, or edit a draft                    | Act immediately with a 5-second undo toast |
| Consequential | Finalize a payroll run or withdraw approved leave | Inline confirmation in place               |
| Irreversible  | Publish payroll, offboarding, F&F, or purge       | Typed or hard confirmation                 |

### 7.2 Loading and layout shift

- Reserve the final height. `QueryState`, `LoadingState`, `EmptyState`, and `QueryErrorState` share a minimum height; override it across all states with `className`.
- Never insert elements above already-rendered content. Keep optional sections hidden until they have rows.

### 7.3 Focus

- Every focus stop shows a 2px ring. Forced-colors mode switches it to a real outline.
- Scroll padding keeps focused items clear of the top bar and tab bar. Dialogs trap focus and restore it on close.

### 7.4 Motion

- State changes take 150ms and layers take 200 to 300ms using `--ease-out`. Animate only `transform` and `opacity`.
- Do not animate data refreshes. Respect reduced-motion preferences globally.

## 8. Responsive, zoom, and language

- Build mobile first. Check 360px, 768px, and 1280px viewports.
- Avoid horizontal page scroll at 400% zoom, 200% text size, or with 40% longer copy. Wrap control rows (`flex-wrap`) and size text containers with `min-h` rather than `h`.
- Use logical classes (`ms-`, `text-start`) in new code. The app is English and left-to-right only; RTL is not built.

## 9. Accessibility (WCAG 2.2 AA)

- Normal text requires 4.5:1 contrast; large text and controls require 3:1.
- Every input has a visible label; error messages link to the field and are announced.
- HR chooses attendance-code colors; `contrastText` selects the foreground text color and warns when neither text color reaches 4.5:1.

## 10. Copy

- Use sentence case. Button labels state the action, such as **Create draft run** instead of **Submit**.
- Lead with the value or outcome: "3 days left", "11 past days not marked".
- Error messages explain what failed and how to recover. Never expose raw database errors.
- Format dates with `formatDateIst` and money with `formatRupees`.

## 11. Quality gates

| Command                | Suites and checks                                                                                                                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run test:unit`    | `token-contrast.test.ts`, `day-line`, `wp9-remediation.test.ts` (banned classes), and `design-guardrails.test.ts` (`text-[11px]`, raw Tailwind palette classes, `text-destructive` text) |
| `bun run test:quality` | `design-quality.spec.ts` (layout shift, focus visibility, zoom and reflow) and `state-coverage.spec.ts` (state matrix)                                                                   |
| `bun run test:visual`  | `tests/visual/screens.spec.ts` compared against 30 Linux baselines in `tests/visual/baselines` (`*-linux.png`)                                                                           |
| `bun run test:a11y`    | `tests/a11y/accessibility.spec.ts`, `tests/a11y/landing.spec.ts`, and `tests/a11y/mobile-core.spec.ts` (axe-core)                                                                        |
| `bun run test:budgets` | Bundle size budgets (`scripts/check-budgets.ts`) after a production build                                                                                                                |

Visual baselines exist only for Linux (`tests/visual/baselines/*-linux.png`). To accept an intentional visual change, run `bun run test:visual:update` and review the changed PNG files like code. Never update baselines just to make a failing run pass.

## 12. Known gaps

- Shell, Home, sign-in, and the landing page were redesigned manually. Most admin screens inherited the new look through tokens and shared components without layout changes.
- Some older screens still write `rounded-md border` manually. Replace those with `surface` when modifying those files.
- RTL and non-Linux or real-GPU visual baselines are not covered.
