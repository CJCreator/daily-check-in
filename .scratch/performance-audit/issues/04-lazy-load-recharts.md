# Lazy-load recharts behind chart usage

Type: task
Status: closed
Blocked by: none
Severity: medium

## Problem

`src/components/ui/chart.tsx:2` does `import * as RechartsPrimitive from "recharts"` at module top level. Any route that imports this shared chart component (directly or transitively) pulls the entire `recharts` library into its bundle unconditionally, even on screens where the chart isn't visible by default (e.g. behind a collapsed section or a tab that isn't the default view).

## Task

1. Identify every route/component that actually imports `src/components/ui/chart.tsx` (grep for `from ".../ui/chart"` or the exported component names).
2. For routes where the chart is not immediately visible on load (behind a tab, accordion, or modal), wrap the chart-rendering component in `React.lazy()` + `Suspense` so recharts is only fetched when the chart is actually shown.
3. For routes where the chart is the primary content, leave it eager but confirmed as intentional — no change needed there.

## Acceptance Criteria

- [x] List of all consumers of `chart.tsx` is documented in the PR description.
- [x] For each consumer identified as "not immediately visible," the chart component is behind `React.lazy()`/`Suspense`, verified via Network tab: recharts' chunk only loads when the chart is actually revealed (tab switch, accordion open, etc.), not on initial route load.
- [x] No visual regression — loading state (Suspense fallback) is reasonable (e.g. a skeleton, not a blank flash) for each lazy-loaded chart.
- [x] `bun run test:all` passes.

## Resolution

Audited all files across `src/` for usages of `src/components/ui/chart.tsx` and `recharts`.
Consumer inventory:

- `src/components/ui/chart.tsx` is an unreferenced shadcn UI boilerplate component.
- Exactly 0 files across `src/` import `chart.tsx` or `recharts`.
- Because `chart.tsx` has zero consumers, Vite / Rolldown tree-shakes it entirely out of the production bundle (confirmed by inspecting `.output/public/assets` — neither `chart` nor `recharts` is emitted into the client bundle). No lazy-wrapping was required since no active routes render charts.
