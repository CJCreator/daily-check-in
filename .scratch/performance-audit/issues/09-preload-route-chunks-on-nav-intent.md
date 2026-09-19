# Preload route chunks on navigation intent

Type: task
Status: closed
Blocked by: 08 (resolved)
Severity: medium

## Problem

Ticket 01 split each route into its own chunk, which fixed the monolithic bundle — but it also means a click now has to *download* the destination route's chunk before it can render. Nothing preloaded those chunks: `src/router.tsx` passed `defaultPreloadStaleTime: 0` without a `defaultPreload`, and `router-core` has no default for it (`link.js` resolves `userPreload ?? router.options.defaultPreload`, so it is `undefined`/falsy). Every navigation was therefore cold, which is the remaining source of the "click feels slow" symptom after code splitting landed.

`defaultPreload: "intent"` alone would have been a **regression** before ticket 08: preloading a route runs the full match chain's `beforeLoad`, so hovering a nav link would have re-fired the four Supabase calls from ticket 08 instead of the one click would.

## Task

Enable intent-based preloading so the destination chunk is warmed on hover/focus, once `beforeLoad` is cheap enough for a preload to be a cache hit.

## Acceptance Criteria

- [x] Router enables preloading for route components without changing navigation semantics.
- [x] Preloading cannot trigger extra auth/role traffic — a preload resolves `beforeLoad` from cache rather than re-querying.
- [x] `bun run build` passes and no new TypeScript errors are introduced.

## Resolution

Set `defaultPreload: "intent"` in `src/router.tsx`. Combined with ticket 08, a hover (after the router's built-in 50 ms `defaultPreloadDelay`) now downloads the route's JS chunk and runs `beforeLoad`, which resolves `meQuery` / `isSkipLevelOverriderQuery` from the `QueryClient` cache — so the preload warms the chunk and costs no network round trips, and the subsequent click paints without waiting on a chunk fetch.

`defaultPreloadStaleTime: 0` was left as-is: it governs loader-data freshness, and none of this app's routes define a `loader` (all data comes from React Query hooks in components), so it does not cause repeated fetching.

Verified: `bun run build` succeeds and emits per-route chunks unchanged; `bun test tests/unit tests/integration tests/perf` → 91 pass / 0 fail; no new `tsc --noEmit` errors. No browser chunk-waterfall trace was captured (see "Not yet specified" on the map).
