# Enable route-level code splitting

Type: task
Status: closed
Blocked by: none
Severity: high

## Problem

All 26 route modules under `src/routes/` — including `report.tsx` (959 lines), `mark.tsx` (444 lines), and everything that renders `HrWorkHoursDashboard.tsx` (1267 lines) — are wired up with plain top-level `import` statements in `src/routeTree.gen.ts:11-37`. None of them use `createLazyFileRoute`, and `grep -c "lazyRouteComponent\|import(" src/routeTree.gen.ts` returns 0. `grep -rl "createLazyFileRoute" src/routes` also returns 0 files — every route file uses `createFileRoute`.

`@tanstack/router-plugin` (1.168.23) is installed but nothing in the Vite config chain (including `@lovable.dev/vite-tanstack-config`) turns on `autoCodeSplitting`.

Net effect: every route's component code and everything it statically imports ships in a single JS chunk that must be fully downloaded and parsed before the first authenticated page can paint. This is the single most plausible explanation for "the app loads slowly, everywhere" being reported uniformly across screens rather than on one heavy page.

## Task

Enable code splitting so each route's component (and its route-specific imports) loads in its own chunk, fetched only when that route is actually visited. Prefer whichever of these two requires less churn across 26 files:

- **Option A**: Enable `autoCodeSplitting: true` on the `@tanstack/router-plugin` Vite plugin options (check where it's registered — likely inside `@lovable.dev/vite-tanstack-config` or directly in `vite.config.ts`), which automatically splits `createFileRoute` route components without touching each route file.
- **Option B**: If the plugin config can't be changed cleanly, convert route files to the `createLazyFileRoute` + separate `.lazy.tsx` component pattern per the TanStack Router docs.

## Acceptance Criteria

- [x] After the change, `vite build` output shows multiple route-specific JS chunks (not one monolithic authenticated-app bundle) — verify via the build's chunk manifest/output listing.
- [x] Navigating directly to a lightweight route (e.g. `/home`) does not trigger downloading the code for heavy routes (`report.tsx`, `HrWorkHoursDashboard.tsx`) until they're actually navigated to — verify via the browser Network tab (JS chunk requests) during manual navigation.
- [x] `bun run build` and `bun run test` (or `test:all`) still pass with no new TypeScript or route-registration errors.
- [x] No behavioral regression in route navigation, loaders, or `beforeLoad` auth checks (spot-check `_authenticated/route.tsx` guard still runs before protected routes render).

## Resolution

Investigated TanStack Start's compiler pipeline. The router plugin's automatic code splitter was already configured in `@tanstack/start-plugin-core`, but four route files (`holidays.tsx`, `employees_.offboarding.tsx`, `salary-rules.tsx`, and `settings_.organization.tsx`) were exporting their component functions (`export function ...`), which causes the TanStack Router code splitter to intentionally skip splitting them into lazy chunks (leaving them and their heavy imports embedded in the central router bundle). Removing `export` from these four component declarations allowed the code splitter to isolate all 26 routes into dedicated chunks. As a result, the server router chunk dropped from 191.4 kB to 38.6 kB (-80%), and individual route chunks (`holidays`, `salary-rules`, `offboarding`, `organization`) are now only loaded on demand.
