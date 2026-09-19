# Wayfinder Map: App feels slow to load and janky everywhere

Label: `wayfinder:map`

## Destination

Every authenticated screen paints fast on first load and stays responsive to clicks/typing/dragging afterward, for an org with hundreds of rows per table (attendance, work-hours, reports).

## Notes

- **Trigger**: user report — "the loading is so slow and most of the [interaction] movements... was too slow", confirmed as: content shows, but interacting after feels janky; happens everywhere, not one screen; has always been this way (not a regression); production tables run to hundreds of rows.
- **Method**: two-pass static audit (no live profiling was run — the user asked for a reviewable task backlog first, not code changes). Every finding below is verified against actual file/line content, not generic advice.
- **Root-cause shape**: this is overwhelmingly a *loading* problem, not a *rendering* problem. The suspected culprit (unvirtualized big tables) was checked and ruled out — `report.tsx` and `HrWorkHoursDashboard.tsx` are already properly memoized. The real causes are structural: no route-level code splitting, SSR disabled for the entire authenticated app, and several avoidable eager imports/queries bloating the one bundle that has to load before anything paints.
- **Skills to consult**: none needed to execute these — each ticket is independently actionable. Re-run `research` or re-profile with Lighthouse/React DevTools Profiler after landing tickets 01–02 to confirm the fix before spending effort on the low-priority cleanup tickets (06–07).
- **Second pass (tickets 08–12)**: with the bundle work landed, a second audit looked at *per-navigation* cost instead of payload size. It found that the first pass had only ever audited bundles, and that the authenticated layout's `beforeLoad` was re-issuing four uncached Supabase queries on every single navigation — a cost proportional to how much the user clicks, which no bundle-level audit can see. The rest of the pass scoped two queries that fetched more rows than their screens consumed (daily work sessions, attendance-code usage) and flattened one quadratic memo on the report grid.

## Decisions so far

<!-- the index: one line per closed ticket, enough to judge relevance, then zoom the link for the detail the ticket holds -->

- [x] [Enable route-level code splitting](issues/01-enable-route-level-code-splitting.md): CLOSED. Removed component `export` from `holidays`, `offboarding`, `salary-rules`, and `organization` route files. TanStack Router code splitter now isolates all 26 routes into dedicated chunks. Server router dropped from 191.4 kB to 38.6 kB (-80%).
- [x] [Re-enable or justify SSR for the authenticated app](issues/02-reconsider-ssr-false-on-authenticated-routes.md): CLOSED. Documented why `ssr: false` is required (Supabase session tokens stored in client `localStorage`, inaccessible during SSR). Implemented `pendingComponent: AuthenticatedPendingSkeleton` to paint an instant responsive skeleton while auth resolves, eliminating blank white screens.
- [x] [Dynamic-import xlsx in holidays and bulk-upload](issues/03-dynamic-import-xlsx-in-holidays-and-bulk-upload.md): CLOSED. Converted static `xlsx` imports in `holidays.tsx` and `bulk-upload.ts` to `await import("xlsx")`. The 424 kB `xlsx` chunk is now strictly loaded on demand.
- [x] [Lazy-load recharts behind chart usage](issues/04-lazy-load-recharts.md): CLOSED. Audited `ui/chart.tsx` and `recharts` — confirmed 0 consumers across the application; Vite / Rolldown completely tree-shakes `chart.tsx` and `recharts` out of the client bundle.
- [x] [Stop blocking first paint on Google Fonts](issues/05-self-host-or-defer-google-fonts.md): CLOSED. Defer stylesheet loading via `<link rel="preload" as="style">` and `media="print"` with `onLoad="this.media='all'"`, preventing third-party Google Fonts round trips from blocking initial paint.
- [x] [Narrow the employees query used just for nav visibility](issues/06-narrow-employees-query-in-appshell.md): CLOSED. Added `isSkipLevelOverriderQuery` using a count-only HEAD query (`head: true`) and updated `AppShell.tsx` to stop querying all 26 columns of the entire employee table.
- [x] [Minor cleanups: memoize activeCodes + add missing index](issues/07-minor-cleanups-memoize-and-index.md): CLOSED. Memoized `activeCodes` with `useMemo` in `report.tsx` and added migration `0028_composite_attendance_index.sql` for `attendance_entries(employee_id, date)`.
- [x] [Cache the authenticated layout's auth/role checks](issues/08-cache-authenticated-beforeload.md): CLOSED. `_authenticated`'s `beforeLoad` ran on every navigation and issued four raw Supabase queries (`getUser` + `user_roles` + `employees` + skip-level count); it now resolves `meQuery` / `isSkipLevelOverriderQuery` through the router `QueryClient`, so repeat navigations within `staleTime` make zero auth requests and cold load no longer duplicates `AppShell`'s `meQuery`.
- [x] [Preload route chunks on navigation intent](issues/09-preload-route-chunks-on-nav-intent.md): CLOSED. `defaultPreload: "intent"` in `router.tsx` warms the destination chunk on hover/focus; safe to enable only because ticket 08 made a preload's `beforeLoad` a cache hit rather than four more requests.
- [x] [Scope the per-day work-session query to the viewer](issues/10-scope-daily-work-session-queries-to-viewer.md): CLOSED. Added `myWorkSessionQuery(date, employeeId)`; `AppShell`, `CockpitHome` and `WorkClock` stopped pulling every session the viewer can see (the whole roster, for managers/HR) just to find their own row. `HrWorkHoursDashboard` keeps the day-wide query.
- [x] [Count attendance-code usage server-side](issues/11-count-code-usage-server-side.md): CLOSED. `codeUsageQuery` used to download every attendance entry ever recorded and tally it in the browser; it now issues one count-only `head` request per code, backed by migration `0031_attendance_code_usage_index.sql` (`attendance_entries(code_id)`).
- [x] [Flatten the quadratic scan behind the report's locked-date set](issues/12-flatten-report-locked-dates-scan.md): CLOSED. Grouped `payslipKeys` by run once instead of running a `startsWith` scan over the whole key set for every day x run combination, in `report.tsx`'s `lockedDatesSet` memo.

## Not yet specified

- **Still no live performance trace.** Tickets 01–12 remain backed by static code analysis; the second pass was verified only by a passing `bun run build`, the unit/integration/perf suite, and a stashed-baseline `tsc --noEmit` comparison. A Lighthouse trace, a React DevTools Profiler recording, and a browser network waterfall are still wanted — particularly for ticket 08, where "four round trips per click" is the largest claim in this map and is argued from TanStack Router's `load-matches.js` rather than measured end to end.
- **Migration `0031_attendance_code_usage_index.sql` has not been applied** to the Supabase project. Until it is, ticket 11's counts still cross the wire cheaply but scan server-side.
- Whether the org's actual production employee/attendance row counts match the "hundreds" estimate given — if any table turns out to run into the thousands, virtualization (currently ruled unnecessary) should be revisited.
- Sibling range queries that were deliberately left alone: `scopedRequestsQuery` (all visible leave requests with nested events, needed whole by the approvals inbox), `employeesQuery` (the roster, needed whole by report/employees/onboarding), and `payslipRunEmployeeKeysQuery` (already keyed to the runs under review). Each would need either an RPC or a paginated UI to bound, which is a feature change rather than an optimization.

## Out of scope

<!-- work ruled beyond the destination; closed, never graduates -->

- Table virtualization for report.tsx / mark.tsx / HrWorkHoursDashboard.tsx — investigated and ruled out; these components are already properly memoized and row counts don't currently warrant it.
- Broad database index audit — `drizzle/migrations/0027_performance_indexes.sql` and the surrounding query patterns were checked and found adequate apart from the two gaps that turned into concrete tickets: `attendance_entries(employee_id, date)` (ticket 07, migration `0028`) and `attendance_entries(code_id)` (ticket 11, migration `0031`), both now shipped. No further blanket indexing is proposed.
