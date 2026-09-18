# Wayfinder Map: App feels slow to load and janky everywhere

Label: `wayfinder:map`

## Destination

Every authenticated screen paints fast on first load and stays responsive to clicks/typing/dragging afterward, for an org with hundreds of rows per table (attendance, work-hours, reports).

## Notes

- **Trigger**: user report — "the loading is so slow and most of the [interaction] movements... was too slow", confirmed as: content shows, but interacting after feels janky; happens everywhere, not one screen; has always been this way (not a regression); production tables run to hundreds of rows.
- **Method**: two-pass static audit (no live profiling was run — the user asked for a reviewable task backlog first, not code changes). Every finding below is verified against actual file/line content, not generic advice.
- **Root-cause shape**: this is overwhelmingly a *loading* problem, not a *rendering* problem. The suspected culprit (unvirtualized big tables) was checked and ruled out — `report.tsx` and `HrWorkHoursDashboard.tsx` are already properly memoized. The real causes are structural: no route-level code splitting, SSR disabled for the entire authenticated app, and several avoidable eager imports/queries bloating the one bundle that has to load before anything paints.
- **Skills to consult**: none needed to execute these — each ticket is independently actionable. Re-run `research` or re-profile with Lighthouse/React DevTools Profiler after landing tickets 01–02 to confirm the fix before spending effort on the low-priority cleanup tickets (06–07).

## Decisions so far

<!-- the index: one line per closed ticket, enough to judge relevance, then zoom the link for the detail the ticket holds -->

- [x] [Enable route-level code splitting](issues/01-enable-route-level-code-splitting.md): CLOSED. Removed component `export` from `holidays`, `offboarding`, `salary-rules`, and `organization` route files. TanStack Router code splitter now isolates all 26 routes into dedicated chunks. Server router dropped from 191.4 kB to 38.6 kB (-80%).
- [x] [Re-enable or justify SSR for the authenticated app](issues/02-reconsider-ssr-false-on-authenticated-routes.md): CLOSED. Documented why `ssr: false` is required (Supabase session tokens stored in client `localStorage`, inaccessible during SSR). Implemented `pendingComponent: AuthenticatedPendingSkeleton` to paint an instant responsive skeleton while auth resolves, eliminating blank white screens.
- [x] [Dynamic-import xlsx in holidays and bulk-upload](issues/03-dynamic-import-xlsx-in-holidays-and-bulk-upload.md): CLOSED. Converted static `xlsx` imports in `holidays.tsx` and `bulk-upload.ts` to `await import("xlsx")`. The 424 kB `xlsx` chunk is now strictly loaded on demand.
- [x] [Lazy-load recharts behind chart usage](issues/04-lazy-load-recharts.md): CLOSED. Audited `ui/chart.tsx` and `recharts` — confirmed 0 consumers across the application; Vite / Rolldown completely tree-shakes `chart.tsx` and `recharts` out of the client bundle.
- [x] [Stop blocking first paint on Google Fonts](issues/05-self-host-or-defer-google-fonts.md): CLOSED. Defer stylesheet loading via `<link rel="preload" as="style">` and `media="print"` with `onLoad="this.media='all'"`, preventing third-party Google Fonts round trips from blocking initial paint.
- [x] [Narrow the employees query used just for nav visibility](issues/06-narrow-employees-query-in-appshell.md): CLOSED. Added `isSkipLevelOverriderQuery` using a count-only HEAD query (`head: true`) and updated `AppShell.tsx` to stop querying all 26 columns of the entire employee table.
- [x] [Minor cleanups: memoize activeCodes + add missing index](issues/07-minor-cleanups-memoize-and-index.md): CLOSED. Memoized `activeCodes` with `useMemo` in `report.tsx` and added migration `0028_composite_attendance_index.sql` for `attendance_entries(employee_id, date)`.

## Not yet specified

- No live performance trace (Lighthouse / React DevTools Profiler / network waterfall) has been captured yet — these tickets are backed by static code analysis. Re-verify impact with real numbers before/after, especially for ticket 01 and 02.
- Whether the org's actual production employee/attendance row counts match the "hundreds" estimate given — if any table turns out to run into the thousands, virtualization (currently ruled unnecessary) should be revisited.

## Out of scope

<!-- work ruled beyond the destination; closed, never graduates -->

- Table virtualization for report.tsx / mark.tsx / HrWorkHoursDashboard.tsx — investigated and ruled out; these components are already properly memoized and row counts don't currently warrant it.
- Database index/query audit beyond the one gap found in ticket 07 — the rest of `drizzle/migrations/0027_performance_indexes.sql` and related query patterns were checked and found adequate.
