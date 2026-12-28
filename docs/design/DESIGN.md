# CheckInDaily design system

The reference for every screen. When this file and a screen disagree, fix the screen.
Tokens live in `src/styles.css`; components in `src/components/ui`.

## 1. Principles

1. **The day is the product.** Most visits are one question: what is my day, and what do I do next? Home answers it with one number, one line and one button.
2. **Calm by default.** Neutral surfaces, one navy accent. Status colours appear only when they mean something.
3. **Every state is designed.** Loading, empty, error and success use shared components of the same height, so nothing jumps.
4. **One pattern per job.** One menu, one surface, one status vocabulary, three confirmation tiers.
5. **Our users' words.** Loss of Pay (LOP), Check in and Check out, Former employee, People. Role names come from display aliases; never hard-code them.

## 2. Colour

Semantic OKLCH tokens only. No raw palette classes and no hex in JSX. Roughly 60% canvas, 30% surface, 10% accent.

| Token                                       | Use                                               |
| ------------------------------------------- | ------------------------------------------------- |
| `background`, `sidebar`, `card`, `popover`  | Canvas, menu, panels, floating layers             |
| `foreground`, `muted-foreground`            | Primary and secondary text                        |
| `border` / `input`                          | Decorative hairline / control border (3:1)        |
| `primary`, `ring`                           | Navy accent, focus ring                           |
| `success`, `warning`, `info`, `destructive` | Solid colour for dots, icons, bars                |
| `*-text`                                    | The same meaning as text, on a tint or the canvas |
| `scrim`                                     | Behind dialogs and drawers                        |

- A tint is the solid token at `/10` with a `/30` border; its text uses the `-text` token.
- Status is never colour alone: `StatusChip` always has an icon and a word; breaks on the day line are striped.
- **Dark mode raises surfaces by lightness**: sidebar, canvas, card, popover, each one step lighter.
- `tests/unit/token-contrast.test.ts` computes WCAG contrast from the tokens in both themes.

## 3. Type

| Class             | Size / line | Weight  | Use                                |
| ----------------- | ----------- | ------- | ---------------------------------- |
| `text-page-title` | 24 / 32     | 650     | The page `h1`                      |
| `text-section`    | 16 / 24     | 600     | Section headings                   |
| `text-sm`         | 14 / 20     | 400–500 | Body, fields, table cells, buttons |
| `text-xs`         | 13 / 18     | 400–500 | Supporting text                    |
| `text-meta`       | 12 / 16     | 500     | Badges, timestamps                 |

Nothing below 12px. `tabular-nums` for money, time, dates and codes. Headings balance; paragraphs avoid a last lonely word.

## 4. Space, shape, depth

- 8px grid with 4px half steps. Page padding 16px on phones, 32px from 768px. Section gap 24px. Panel padding 20–24px.
- Radii are concentric: `sm` 4 inside `md` 8 inside `lg` 12. `xl` 16 is for dialogs.
- `surface` (border, `lg` radius, card, `shadow-xs`) is the only panel look. Outside `components/ui`, do not write `rounded-lg`, `shadow-md` or gradients by hand; `wp9-remediation.test.ts` fails if you do.
- Four elevations: `xs` resting, `sm` raised, `md` popover, `lg` dialog.
- Layers are named: `layer-header` 30, `layer-tabbar` 40, `layer-overlay` 50, `layer-skip-link` 60.

## 5. Layout and navigation

- **From 1280px:** fixed sidebar and a slim top bar (search, shift status, notifications, account).
- **Below 1280px:** the same menu (`AppNav`) in a drawer.
- **Phones:** a bottom tab bar in the thumb zone, clear of the safe area.
- Daily pages sit at the top of the menu; admin hubs collapse below. Items come from `src/lib/nav.ts` and follow the person's access.
- A page is a title row with at most one primary action, then content. The hub name sits above the title.
- `wide` for tables and dashboards, `narrow` for forms, set in `src/lib/nav.ts`.
- `Ctrl K` or `⌘K` opens the command palette; approvals add `J` `K` `A` `R`.

## 6. Components

| Need                 | Use                                                      |
| -------------------- | -------------------------------------------------------- |
| Section or container | `surface` utility, `Panel`                               |
| Wide table           | `DataTableFrame` + `ui/table` (scrolls inside the frame) |
| Records on a phone   | `ResponsiveList`                                         |
| Any query            | `QueryState` (loading, error with retry, empty)          |
| Empty                | `EmptyState`: what is missing, then what to do           |
| Status words         | `StatusChip`                                             |
| Summary numbers      | `StatRow`                                                |
| Choice of 2–4        | `ToggleGroup`, `Tabs`                                    |
| Confirmation         | `ConfirmDialog`, see 7.1                                 |
| Leave request        | `LeaveRequestSheet` via `useLeaveSheet()`                |
| The working day      | `DayLine` (pure maths in `lib/day-line.ts`)              |
| Menu                 | `AppNav`                                                 |

**States every control has:** rest, hover, focus-visible, pressed (scale 0.98), disabled, busy, invalid. Targets are 44px on phones.

## 7. Interaction

### 7.1 Three confirmation tiers

| Tier          | When                                               | Pattern                               |
| ------------- | -------------------------------------------------- | ------------------------------------- |
| Reversible    | Approve, mark, edit a draft                        | Act at once; undo toast for 5 seconds |
| Consequential | Finalise a payroll run, withdraw approved leave    | Inline confirmation in place          |
| Irreversible  | Publish payroll, offboarding, F&F, retention purge | Typed or hard confirmation            |

### 7.2 Loading and layout shift

- Reserve the final height. `QueryState`, `LoadingState`, `EmptyState` and `QueryErrorState` share a minimum height; if you set one, set it for all of them through `className`.
- Never insert something above content that is already there. An optional section stays hidden until it has rows.

### 7.3 Focus

- Every stop shows a 2px ring. In forced-colours mode it becomes a real outline.
- Scroll padding keeps a focused item clear of the top bar and tab bar. Dialogs trap focus and give it back.

### 7.4 Motion

- 150ms for state changes, 200–300ms for layers, `--ease-out`. Only `transform` and `opacity` move. No motion on data refresh. Reduced motion is respected globally.

## 8. Responsive, zoom and language

- Mobile first. Check 360, 768 and 1280px.
- No sideways page scroll at 400% zoom, 200% text size, or with words 40% longer. Rows of controls wrap (`flex-wrap`); text containers use `min-h`, not `h`.
- Use logical classes (`ms-`, `text-start`) in new code. The app is English and left-to-right only; RTL has not been built.

## 9. Accessibility (WCAG 2.2 AA)

- Text 4.5:1; large text and controls 3:1.
- Every field has a visible label; errors link to the field and are announced.
- Attendance-code colours are chosen by HR; `contrastText` picks the letter colour.

## 10. Copy

- Sentence case. Buttons say what happens: "Create draft run", not "Submit".
- Lead with the thing or the outcome: "3 days left", "11 past days not marked".
- Errors say what failed and what to do. Never show database text.
- Dates `formatDateIst`; money `formatRupees`.

## 11. Quality gates

| Command                | Checks                                                                                                                        |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `bun run test:unit`    | Token contrast, day-line maths, banned classes                                                                                |
| `bun run test:quality` | Layout shift (slow data, slow CPU, two widths, first and repeat visit), focus in four settings, zoom and reflow, state matrix |
| `bun run test:visual`  | Screenshots with a fixed clock and data                                                                                       |
| `bun run test:a11y`    | axe                                                                                                                           |
| `bun run test:budgets` | Bundle size, after a build                                                                                                    |

Visual baselines are Linux only (`tests/visual/baselines`). To accept an intended change run `bun run test:visual:update` and review the images in the commit like code. Never update them to make a run pass.

## 12. Known gaps

- Shell, Home, sign-in and the landing page were redesigned by hand. Most admin screens took on the new look through tokens and shared components; their layouts are unchanged.
- Older code still writes `rounded-md border` by hand in places. Move it to `surface` when you touch it.
- Not covered: RTL, and baselines for macOS, Windows or a real GPU.
